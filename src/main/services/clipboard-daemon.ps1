# is-delulu Native Windows Clipboard Daemon
# Uses user32!AddClipboardFormatListener + WM_CLIPBOARDUPDATE (0x031D) on an STA message-only window.
# Supports CF_UNICODETEXT, CF_HDROP, PNG, JPEG/JFIF, CF_DIBV5, CF_DIB, CF_BITMAP, and CF_ENHMETAFILE.

param(
    [string]$StorageDir = ""
)

[Console]::InputEncoding  = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Windows.Forms, System.Drawing -ErrorAction Stop

if (-not $StorageDir) {
    $StorageDir = Join-Path $env:APPDATA "is-delulu\clipboard-history"
}

$refs = @(
    [System.Windows.Forms.NativeWindow].Assembly.Location,
    [System.Drawing.Bitmap].Assembly.Location,
    [System.Security.Cryptography.SHA256].Assembly.Location
) | Where-Object { $_ } | Select-Object -Unique

Add-Type -ReferencedAssemblies $refs -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;

public class ClipboardNativeDaemon {
    const int WM_CLIPBOARDUPDATE = 0x031D;

    const uint CF_BITMAP = 2;
    const uint CF_DIB = 8;
    const uint CF_UNICODETEXT = 13;
    const uint CF_ENHMETAFILE = 14;
    const uint CF_HDROP = 15;
    const uint CF_DIBV5 = 17;

    [DllImport("user32.dll", SetLastError = true)]
    static extern bool AddClipboardFormatListener(IntPtr hwnd);

    [DllImport("user32.dll", SetLastError = true)]
    static extern bool RemoveClipboardFormatListener(IntPtr hwnd);

    [DllImport("user32.dll")]
    static extern uint GetClipboardSequenceNumber();

    [DllImport("user32.dll", SetLastError = true)]
    static extern bool OpenClipboard(IntPtr hWndNewOwner);

    [DllImport("user32.dll", SetLastError = true)]
    static extern bool CloseClipboard();

    [DllImport("user32.dll")]
    static extern uint EnumClipboardFormats(uint format);

    [DllImport("user32.dll", SetLastError = true)]
    static extern bool IsClipboardFormatAvailable(uint format);

    [DllImport("user32.dll")]
    static extern IntPtr GetClipboardData(uint uFormat);

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern uint RegisterClipboardFormat(string lpszFormat);

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern int GetClipboardFormatName(uint format, StringBuilder lpszFormatName, int cchMaxCount);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern IntPtr GlobalLock(IntPtr hMem);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GlobalUnlock(IntPtr hMem);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern UIntPtr GlobalSize(IntPtr hMem);

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    static extern uint DragQueryFile(IntPtr hDrop, uint iFile, StringBuilder lpszFile, int cch);

    static uint CF_PNG_1;
    static uint CF_PNG_2;
    static uint CF_JPG_1;
    static uint CF_JPG_2;
    static uint CF_URL_W;

    static string storageDir;
    static string imagesDir;
    static string thumbsDir;
    static readonly object emitLock = new object();
    static volatile bool isPaused = false;
    static uint lastProcessedSeq = 0;

    static SynchronizationContext staCtx;
    static WatcherWindow watcher;
    static System.Windows.Forms.Timer debounceTimer;

    class WatcherWindow : NativeWindow {
        public bool ListenerAttached = false;

        public WatcherWindow() {
            CreateParams cp = new CreateParams();
            cp.Caption = "is-delulu-clipboard-watcher";
            cp.Parent = new IntPtr(-3); // HWND_MESSAGE
            CreateHandle(cp);
            ListenerAttached = AddClipboardFormatListener(this.Handle);
        }

        protected override void WndProc(ref Message m) {
            if (m.Msg == WM_CLIPBOARDUPDATE) {
                ScheduleRead();
                return;
            }
            base.WndProc(ref m);
        }

        public void Shutdown() {
            if (this.Handle != IntPtr.Zero) {
                if (ListenerAttached) {
                    RemoveClipboardFormatListener(this.Handle);
                    ListenerAttached = false;
                }
                DestroyHandle();
            }
        }
    }

    static void ScheduleRead() {
        if (isPaused || debounceTimer == null) return;
        debounceTimer.Stop();
        debounceTimer.Start();
    }

    static string JsonEscape(string s) {
        if (s == null) return "null";
        StringBuilder sb = new StringBuilder(s.Length + 16);
        sb.Append('"');
        for (int i = 0; i < s.Length; i++) {
            char c = s[i];
            if (c == '\\') sb.Append("\\\\");
            else if (c == '"') sb.Append("\\\"");
            else if (c == '\b') sb.Append("\\b");
            else if (c == '\f') sb.Append("\\f");
            else if (c == '\n') sb.Append("\\n");
            else if (c == '\r') sb.Append("\\r");
            else if (c == '\t') sb.Append("\\t");
            else if (c < 0x20) sb.AppendFormat("\\u{0:X4}", (int)c);
            else sb.Append(c);
        }
        sb.Append('"');
        return sb.ToString();
    }

    static void EmitLine(string json) {
        lock (emitLock) {
            Console.Out.WriteLine(json);
            Console.Out.Flush();
        }
    }

    static void EmitStatus(string status, string detail) {
        EmitLine("{\"event\":\"status\",\"status\":" + JsonEscape(status) + ",\"detail\":" + JsonEscape(detail) + ",\"seq\":" + GetClipboardSequenceNumber() + "}");
    }

    static byte[] ReadGlobalBytes(uint format) {
        IntPtr hMem = GetClipboardData(format);
        if (hMem == IntPtr.Zero) return null;
        UIntPtr sizePtr = GlobalSize(hMem);
        ulong size = sizePtr.ToUInt64();
        if (size == 0 || size > 32UL * 1024UL * 1024UL) return null;
        IntPtr ptr = GlobalLock(hMem);
        if (ptr == IntPtr.Zero) return null;
        try {
            byte[] buf = new byte[(int)size];
            Marshal.Copy(ptr, buf, 0, buf.Length);
            return buf;
        } finally {
            GlobalUnlock(hMem);
        }
    }

    static string ReadUnicodeText() {
        IntPtr hMem = GetClipboardData(CF_UNICODETEXT);
        if (hMem == IntPtr.Zero) return null;
        UIntPtr sizePtr = GlobalSize(hMem);
        ulong size = sizePtr.ToUInt64();
        if (size == 0 || size > 4UL * 1024UL * 1024UL) return null;
        IntPtr ptr = GlobalLock(hMem);
        if (ptr == IntPtr.Zero) return null;
        try {
            string s = Marshal.PtrToStringUni(ptr);
            return s;
        } finally {
            GlobalUnlock(hMem);
        }
    }

    static string[] ReadHDropFiles() {
        IntPtr hDrop = GetClipboardData(CF_HDROP);
        if (hDrop == IntPtr.Zero) return null;
        uint count = DragQueryFile(hDrop, 0xFFFFFFFF, null, 0);
        if (count == 0) return null;
        uint max = Math.Min(count, 50u);
        List<string> list = new List<string>((int)max);
        for (uint i = 0; i < max; i++) {
            uint len = DragQueryFile(hDrop, i, null, 0);
            if (len > 0 && len < 32768) {
                StringBuilder sb = new StringBuilder((int)len + 2);
                DragQueryFile(hDrop, i, sb, sb.Capacity);
                string path = sb.ToString();
                if (!string.IsNullOrEmpty(path)) list.Add(path);
            }
        }
        return list.Count > 0 ? list.ToArray() : null;
    }

    static Bitmap DecodeDib(byte[] dib) {
        if (dib == null || dib.Length < 40) return null;
        int headerSize = BitConverter.ToInt32(dib, 0);
        if (headerSize < 40 || headerSize > dib.Length) return null;
        int width = BitConverter.ToInt32(dib, 4);
        int rawHeight = BitConverter.ToInt32(dib, 8);
        int height = Math.Abs(rawHeight);
        ushort planes = BitConverter.ToUInt16(dib, 12);
        ushort bpp = BitConverter.ToUInt16(dib, 14);
        uint compression = BitConverter.ToUInt32(dib, 16);
        uint colorsUsed = BitConverter.ToUInt32(dib, 32);

        if (width <= 0 || height <= 0 || width > 16384 || height > 16384 || planes != 1) return null;

        int maskBytes = 0;
        if (headerSize == 40 && compression == 3) maskBytes = 12; // BI_BITFIELDS masks after BITMAPINFOHEADER
        int paletteEntries = 0;
        if (bpp <= 8) {
            paletteEntries = colorsUsed > 0 ? (int)colorsUsed : (1 << bpp);
        }
        int paletteBytes = paletteEntries * 4;
        int pixelOffset = headerSize + maskBytes + paletteBytes;

        // Fast, alpha-preserving decode for 32bpp DIB / DIBv5
        if (bpp == 32 && (compression == 0 || compression == 3) && pixelOffset < dib.Length) {
            int stride = width * 4;
            if ((long)pixelOffset + (long)stride * height <= dib.Length) {
                uint rMask = 0x00FF0000, gMask = 0x0000FF00, bMask = 0x000000FF, aMask = 0xFF000000;
                if (compression == 3 && headerSize >= 52 && dib.Length >= 56) {
                    rMask = BitConverter.ToUInt32(dib, 40);
                    gMask = BitConverter.ToUInt32(dib, 44);
                    bMask = BitConverter.ToUInt32(dib, 48);
                    aMask = (headerSize >= 56) ? BitConverter.ToUInt32(dib, 52) : 0;
                } else if (compression == 3 && headerSize == 40 && dib.Length >= 52) {
                    rMask = BitConverter.ToUInt32(dib, 40);
                    gMask = BitConverter.ToUInt32(dib, 44);
                    bMask = BitConverter.ToUInt32(dib, 48);
                    aMask = 0;
                }

                // Check if buffer actually carries non-zero alpha when aMask != 0 or BI_RGB 32bpp
                bool hasAnyAlpha = false;
                if (rMask == 0x00FF0000 && gMask == 0x0000FF00 && bMask == 0x000000FF) {
                    for (int y = 0; y < height && !hasAnyAlpha; y++) {
                        int rowOff = pixelOffset + y * stride;
                        for (int x = 0; x < width; x++) {
                            if (dib[rowOff + x * 4 + 3] != 0) { hasAnyAlpha = true; break; }
                        }
                    }
                    Bitmap bmp = new Bitmap(width, height, PixelFormat.Format32bppArgb);
                    BitmapData bd = bmp.LockBits(new Rectangle(0, 0, width, height), ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
                    try {
                        bool bottomUp = rawHeight > 0;
                        byte[] rowBuf = new byte[stride];
                        for (int y = 0; y < height; y++) {
                            int srcY = bottomUp ? (height - 1 - y) : y;
                            Buffer.BlockCopy(dib, pixelOffset + srcY * stride, rowBuf, 0, stride);
                            if (!hasAnyAlpha || aMask == 0) {
                                for (int x = 0; x < width; x++) rowBuf[x * 4 + 3] = 255;
                            }
                            Marshal.Copy(rowBuf, 0, IntPtr.Add(bd.Scan0, y * bd.Stride), stride);
                        }
                    } finally {
                        bmp.UnlockBits(bd);
                    }
                    return bmp;
                }
            }
        }

        // Standard BMP file header wrap for 24bpp, palette, top-down, etc.
        byte[] bmpBytes = new byte[14 + dib.Length];
        bmpBytes[0] = (byte)'B';
        bmpBytes[1] = (byte)'M';
        Buffer.BlockCopy(BitConverter.GetBytes(bmpBytes.Length), 0, bmpBytes, 2, 4);
        Buffer.BlockCopy(BitConverter.GetBytes(14 + pixelOffset), 0, bmpBytes, 10, 4);
        Buffer.BlockCopy(dib, 0, bmpBytes, 14, dib.Length);

        using (MemoryStream ms = new MemoryStream(bmpBytes))
        using (Image img = Image.FromStream(ms, false, true)) {
            return new Bitmap(img);
        }
    }

    static string Sha256Hex(byte[] data) {
        using (SHA256 sha = SHA256.Create()) {
            byte[] hash = sha.ComputeHash(data);
            StringBuilder sb = new StringBuilder(hash.Length * 2);
            for (int i = 0; i < hash.Length; i++) sb.AppendFormat("{0:x2}", hash[i]);
            return sb.ToString();
        }
    }

    static string SaveBitmapAsPngAndThumb(Bitmap src, string id, out int width, out int height, out long pngBytesLen, out string thumbDataUrl, out string shaHex) {
        width = src.Width;
        height = src.Height;
        string imgPath = Path.Combine(imagesDir, id + ".png");
        string thumbPath = Path.Combine(thumbsDir, id + ".png");

        byte[] pngBytes;
        using (MemoryStream ms = new MemoryStream()) {
            src.Save(ms, ImageFormat.Png);
            pngBytes = ms.ToArray();
        }
        pngBytesLen = pngBytes.Length;
        shaHex = Sha256Hex(pngBytes);
        File.WriteAllBytes(imgPath, pngBytes);

        int maxDim = 160;
        double scale = Math.Min(1.0, Math.Min((double)maxDim / Math.Max(1, width), (double)maxDim / Math.Max(1, height)));
        int tw = Math.Max(1, (int)Math.Round(width * scale));
        int th = Math.Max(1, (int)Math.Round(height * scale));
        using (Bitmap thumb = new Bitmap(tw, th, PixelFormat.Format32bppArgb))
        using (Graphics g = Graphics.FromImage(thumb)) {
            g.CompositingMode = CompositingMode.SourceCopy;
            g.CompositingQuality = CompositingQuality.HighQuality;
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.SmoothingMode = SmoothingMode.HighQuality;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.DrawImage(src, 0, 0, tw, th);
            using (MemoryStream tms = new MemoryStream()) {
                thumb.Save(tms, ImageFormat.Png);
                byte[] tBytes = tms.ToArray();
                File.WriteAllBytes(thumbPath, tBytes);
                thumbDataUrl = "data:image/png;base64," + Convert.ToBase64String(tBytes);
            }
        }
        return imgPath;
    }

    static string SaveRawPngAndThumb(byte[] pngBytes, string id, out int width, out int height, out long pngBytesLen, out string thumbDataUrl, out string shaHex) {
        using (MemoryStream ms = new MemoryStream(pngBytes))
        using (Image img = Image.FromStream(ms, false, true))
        using (Bitmap bmp = new Bitmap(img)) {
            width = bmp.Width;
            height = bmp.Height;
            pngBytesLen = pngBytes.Length;
            shaHex = Sha256Hex(pngBytes);
            string imgPath = Path.Combine(imagesDir, id + ".png");
            string thumbPath = Path.Combine(thumbsDir, id + ".png");
            File.WriteAllBytes(imgPath, pngBytes);

            int maxDim = 160;
            double scale = Math.Min(1.0, Math.Min((double)maxDim / Math.Max(1, width), (double)maxDim / Math.Max(1, height)));
            int tw = Math.Max(1, (int)Math.Round(width * scale));
            int th = Math.Max(1, (int)Math.Round(height * scale));
            using (Bitmap thumb = new Bitmap(tw, th, PixelFormat.Format32bppArgb))
            using (Graphics g = Graphics.FromImage(thumb)) {
                g.CompositingMode = CompositingMode.SourceCopy;
                g.CompositingQuality = CompositingQuality.HighQuality;
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.SmoothingMode = SmoothingMode.HighQuality;
                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                g.DrawImage(bmp, 0, 0, tw, th);
                using (MemoryStream tms = new MemoryStream()) {
                    thumb.Save(tms, ImageFormat.Png);
                    byte[] tBytes = tms.ToArray();
                    File.WriteAllBytes(thumbPath, tBytes);
                    thumbDataUrl = "data:image/png;base64," + Convert.ToBase64String(tBytes);
                }
            }
            return imgPath;
        }
    }

    static void CaptureCurrentClipboard(bool force, bool isSeed) {
        if (isPaused) return;
        uint seq = GetClipboardSequenceNumber();
        if (!force && seq != 0 && seq == lastProcessedSeq) return;

        bool opened = false;
        int[] delays = new int[] { 20, 30, 40, 50, 60, 80, 100, 120 };
        for (int attempt = 0; attempt < delays.Length; attempt++) {
            if (OpenClipboard(IntPtr.Zero)) {
                opened = true;
                break;
            }
            Thread.Sleep(delays[attempt]);
        }
        if (!opened) {
            EmitStatus("busy", "OpenClipboard failed after retries");
            return;
        }

        string[] files = null;
        byte[] rawImageBytes = null;
        string imageKind = null;
        Bitmap decodedBmp = null;
        string text = null;
        string urlHint = null;
        List<string> fmtNames = new List<string>();

        try {
            seq = GetClipboardSequenceNumber();
            uint fmt = 0;
            bool hasHDrop = false, hasPng1 = false, hasPng2 = false, hasJpg1 = false, hasJpg2 = false;
            bool hasDibV5 = false, hasDib = false, hasBitmap = false, hasEmf = false, hasText = false, hasUrlW = false;

            while ((fmt = EnumClipboardFormats(fmt)) != 0) {
                if (fmt == CF_HDROP) { hasHDrop = true; fmtNames.Add("CF_HDROP"); }
                else if (fmt == CF_PNG_1) { hasPng1 = true; fmtNames.Add("PNG"); }
                else if (fmt == CF_PNG_2) { hasPng2 = true; fmtNames.Add("image/png"); }
                else if (fmt == CF_JPG_1) { hasJpg1 = true; fmtNames.Add("JFIF"); }
                else if (fmt == CF_JPG_2) { hasJpg2 = true; fmtNames.Add("image/jpeg"); }
                else if (fmt == CF_DIBV5) { hasDibV5 = true; fmtNames.Add("CF_DIBV5"); }
                else if (fmt == CF_DIB) { hasDib = true; fmtNames.Add("CF_DIB"); }
                else if (fmt == CF_BITMAP) { hasBitmap = true; fmtNames.Add("CF_BITMAP"); }
                else if (fmt == CF_ENHMETAFILE) { hasEmf = true; fmtNames.Add("CF_ENHMETAFILE"); }
                else if (fmt == CF_UNICODETEXT) { hasText = true; fmtNames.Add("CF_UNICODETEXT"); }
                else if (fmt == CF_URL_W) { hasUrlW = true; fmtNames.Add("UniformResourceLocatorW"); }
            }

            if (hasHDrop) {
                files = ReadHDropFiles();
            }

            if (files == null) {
                if (hasPng1 || hasPng2) {
                    rawImageBytes = ReadGlobalBytes(hasPng1 ? CF_PNG_1 : CF_PNG_2);
                    if (rawImageBytes != null) imageKind = "PNG";
                }
                if (rawImageBytes == null && (hasJpg1 || hasJpg2)) {
                    rawImageBytes = ReadGlobalBytes(hasJpg1 ? CF_JPG_1 : CF_JPG_2);
                    if (rawImageBytes != null) imageKind = "JPEG";
                }
                if (rawImageBytes == null && hasDibV5) {
                    rawImageBytes = ReadGlobalBytes(CF_DIBV5);
                    if (rawImageBytes != null) imageKind = "CF_DIBV5";
                }
                if (rawImageBytes == null && hasDib) {
                    rawImageBytes = ReadGlobalBytes(CF_DIB);
                    if (rawImageBytes != null) imageKind = "CF_DIB";
                }
                if (rawImageBytes == null && hasBitmap) {
                    IntPtr hBmp = GetClipboardData(CF_BITMAP);
                    if (hBmp != IntPtr.Zero) {
                        try {
                            using (Bitmap tmp = Image.FromHbitmap(hBmp)) {
                                decodedBmp = new Bitmap(tmp);
                                imageKind = "CF_BITMAP";
                            }
                        } catch {}
                    }
                }
                if (rawImageBytes == null && decodedBmp == null && hasEmf && !hasText) {
                    IntPtr hEmf = GetClipboardData(CF_ENHMETAFILE);
                    if (hEmf != IntPtr.Zero) {
                        try {
                            using (Metafile mf = new Metafile(hEmf, false)) {
                                int w = Math.Min(1920, Math.Max(1, mf.Width));
                                int h = Math.Min(1920, Math.Max(1, mf.Height));
                                Bitmap b = new Bitmap(w, h, PixelFormat.Format32bppArgb);
                                using (Graphics g = Graphics.FromImage(b)) {
                                    g.Clear(Color.White);
                                    g.DrawImage(mf, 0, 0, w, h);
                                }
                                decodedBmp = b;
                                imageKind = "CF_ENHMETAFILE";
                            }
                        } catch {}
                    }
                }
            }

            if (files == null && rawImageBytes == null && decodedBmp == null) {
                if (hasText) {
                    text = ReadUnicodeText();
                } else if (hasUrlW) {
                    byte[] urlBytes = ReadGlobalBytes(CF_URL_W);
                    if (urlBytes != null && urlBytes.Length >= 2) {
                        text = Encoding.Unicode.GetString(urlBytes).TrimEnd('\0');
                    }
                }
            } else if (hasText) {
                urlHint = ReadUnicodeText();
            }
        } finally {
            CloseClipboard();
        }

        lastProcessedSeq = seq;

        try {
            if (files != null && files.Length > 0) {
                long totalBytes = 0;
                StringBuilder filesJson = new StringBuilder("[");
                for (int i = 0; i < files.Length; i++) {
                    if (i > 0) filesJson.Append(',');
                    filesJson.Append(JsonEscape(files[i]));
                    try {
                        if (File.Exists(files[i])) totalBytes += new FileInfo(files[i]).Length;
                    } catch {}
                }
                filesJson.Append(']');
                string joined = string.Join("\n", files);
                string sha = Sha256Hex(Encoding.UTF8.GetBytes("files:" + joined));
                EmitLine("{\"event\":\"clipboard\",\"kind\":\"files\",\"seed\":" + (isSeed ? "true" : "false") + ",\"seq\":" + seq + ",\"files\":" + filesJson.ToString() + ",\"fileCount\":" + files.Length + ",\"totalBytes\":" + totalBytes + ",\"sha256\":" + JsonEscape(sha) + "}");
                return;
            }

            if (rawImageBytes != null || decodedBmp != null) {
                string id = "clip-img-" + DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + "-" + Guid.NewGuid().ToString("N").Substring(0, 6);
                int w = 0, h = 0;
                long pngLen = 0;
                string thumbUrl = "";
                string sha = "";
                string imgPath = null;

                try {
                    if (decodedBmp == null) {
                        if (imageKind == "PNG") {
                            imgPath = SaveRawPngAndThumb(rawImageBytes, id, out w, out h, out pngLen, out thumbUrl, out sha);
                        } else if (imageKind == "JPEG") {
                            using (MemoryStream ms = new MemoryStream(rawImageBytes))
                            using (Image img = Image.FromStream(ms, false, true))
                            using (Bitmap bmp = new Bitmap(img)) {
                                imgPath = SaveBitmapAsPngAndThumb(bmp, id, out w, out h, out pngLen, out thumbUrl, out sha);
                            }
                        } else if (imageKind == "CF_DIBV5" || imageKind == "CF_DIB") {
                            using (Bitmap bmp = DecodeDib(rawImageBytes)) {
                                if (bmp != null) {
                                    imgPath = SaveBitmapAsPngAndThumb(bmp, id, out w, out h, out pngLen, out thumbUrl, out sha);
                                }
                            }
                        }
                    } else {
                        using (decodedBmp) {
                            imgPath = SaveBitmapAsPngAndThumb(decodedBmp, id, out w, out h, out pngLen, out thumbUrl, out sha);
                        }
                    }
                } catch (Exception ex) {
                    EmitStatus("image_decode_error", ex.Message);
                    return;
                }

                if (!string.IsNullOrEmpty(imgPath)) {
                    EmitLine("{\"event\":\"clipboard\",\"kind\":\"image\",\"seed\":" + (isSeed ? "true" : "false") + ",\"id\":" + JsonEscape(id) + ",\"seq\":" + seq + ",\"imagePath\":" + JsonEscape(imgPath) + ",\"thumbnailDataUrl\":" + JsonEscape(thumbUrl) + ",\"width\":" + w + ",\"height\":" + h + ",\"bytes\":" + pngLen + ",\"sourceFormat\":" + JsonEscape(imageKind) + ",\"urlHint\":" + JsonEscape(urlHint) + ",\"sha256\":" + JsonEscape(sha) + "}");
                }
                return;
            }

            if (!string.IsNullOrEmpty(text) && !string.IsNullOrWhiteSpace(text)) {
                if (text.Length > 1000000) text = text.Substring(0, 1000000);
                string sha = Sha256Hex(Encoding.UTF8.GetBytes("text:" + text));
                EmitLine("{\"event\":\"clipboard\",\"kind\":\"text\",\"seed\":" + (isSeed ? "true" : "false") + ",\"seq\":" + seq + ",\"text\":" + JsonEscape(text) + ",\"sha256\":" + JsonEscape(sha) + "}");
            }
        } catch (Exception ex) {
            EmitStatus("capture_error", ex.Message);
        }
    }

    public static int Run(string dir) {
        storageDir = dir;
        imagesDir = Path.Combine(storageDir, "images");
        thumbsDir = Path.Combine(storageDir, "thumbs");
        Directory.CreateDirectory(imagesDir);
        Directory.CreateDirectory(thumbsDir);

        CF_PNG_1 = RegisterClipboardFormat("PNG");
        CF_PNG_2 = RegisterClipboardFormat("image/png");
        CF_JPG_1 = RegisterClipboardFormat("JFIF");
        CF_JPG_2 = RegisterClipboardFormat("image/jpeg");
        CF_URL_W = RegisterClipboardFormat("UniformResourceLocatorW");

        Application.EnableVisualStyles();
        WindowsFormsSynchronizationContext ctx = new WindowsFormsSynchronizationContext();
        SynchronizationContext.SetSynchronizationContext(ctx);
        staCtx = ctx;

        debounceTimer = new System.Windows.Forms.Timer();
        debounceTimer.Interval = 35;
        debounceTimer.Tick += delegate {
            debounceTimer.Stop();
            CaptureCurrentClipboard(false, false);
        };

        watcher = new WatcherWindow();
        if (!watcher.ListenerAttached) {
            EmitStatus("listener_failed", "AddClipboardFormatListener returned false");
        } else {
            EmitStatus("ready", "AddClipboardFormatListener attached");
        }

        // Initial seed read on startup
        CaptureCurrentClipboard(true, true);

        Thread stdinThread = new Thread(delegate() {
            try {
                string line;
                while ((line = Console.In.ReadLine()) != null) {
                    string cmd = line.Trim().ToUpperInvariant();
                    if (cmd == "EXIT") {
                        staCtx.Post(delegate {
                            if (debounceTimer != null) debounceTimer.Stop();
                            if (watcher != null) watcher.Shutdown();
                            Application.ExitThread();
                        }, null);
                        break;
                    } else if (cmd == "READ_NOW") {
                        staCtx.Post(delegate { CaptureCurrentClipboard(true, true); }, null);
                    } else if (cmd == "PAUSE") {
                        isPaused = true;
                        EmitStatus("paused", "Monitoring paused");
                    } else if (cmd == "RESUME") {
                        isPaused = false;
                        EmitStatus("resumed", "Monitoring resumed");
                        staCtx.Post(delegate { CaptureCurrentClipboard(true, true); }, null);
                    }
                }
            } catch {}
        });
        stdinThread.IsBackground = true;
        stdinThread.Start();

        Application.Run();
        watcher.Shutdown();
        return 0;
    }
}
'@

[ClipboardNativeDaemon]::Run($StorageDir)
