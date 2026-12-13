import React, { useState, useMemo, useRef } from 'react'
import { ArrowUpDown } from 'lucide-react'
import { useIslandStore } from '../../store/useIslandStore'

const TIMEFRAMES = ['1m', '5m', '10m', '15m', '20m'] as const
type Timeframe = (typeof TIMEFRAMES)[number]

interface CircularProgressRingProps {
  percentage: number | null
  color: string
  size?: number
  strokeWidth?: number
}

const CircularProgressRing: React.FC<CircularProgressRingProps> = ({
  percentage,
  color,
  size = 72,
  strokeWidth = 6
}) => {
  const radius = (size - strokeWidth) / 2
  const circumference = 2 * Math.PI * radius
  const validPercent = percentage !== null ? Math.min(100, Math.max(0, percentage)) : 0
  const offset = circumference - (validPercent / 100) * circumference

  return (
    <div style={{ position: 'relative', width: `${size}px`, height: `${size}px`, flexShrink: 0 }}>
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        style={{ transform: 'rotate(-90deg)', transformOrigin: 'center' }}
      >
        {/* Track circle */}
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--slider-track-bg)"
          strokeWidth={strokeWidth}
        />
        {/* Progress stroke */}
        {percentage !== null && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={offset}
            style={{ transition: 'stroke-dashoffset 400ms cubic-bezier(0.33, 1, 0.68, 1)' }}
          />
        )}
      </svg>
      {/* Centered percentage label */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center'
        }}
      >
        <span
          className="tabular-nums font-mono"
          style={{
            fontFamily: 'var(--font-mono)',
            fontSize: '15px',
            fontWeight: 700,
            color: 'var(--text-primary)',
            letterSpacing: '-0.02em'
          }}
        >
          {percentage !== null ? `${Math.round(percentage)}%` : '--'}
        </span>
      </div>
    </div>
  )
}

interface StatMetricCardProps {
  percentage: number | null
  color: string
  label: string
  subtitle: string
  chips: string[]
}

const StatMetricCard: React.FC<StatMetricCardProps> = ({
  percentage,
  color,
  label,
  subtitle,
  chips
}) => {
  return (
    <div
      style={{
        height: '200px',
        padding: '14px 10px 12px 10px',
        borderRadius: '14px',
        clipPath: 'inset(0 round 14px)',
        isolation: 'isolate',
        background: 'var(--surface-glass)',
        border: '1px solid var(--surface-glass-border)',
        boxShadow: 'var(--surface-glass-shadow)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'space-between',
        textAlign: 'center',
        minWidth: 0,
        boxSizing: 'border-box'
      }}
    >
      <CircularProgressRing percentage={percentage} color={color} size={72} strokeWidth={6} />
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          width: '100%',
          minWidth: 0,
          gap: '3px'
        }}
      >
        <span
          style={{
            fontFamily: 'var(--font-ui)',
            fontSize: '12.5px',
            fontWeight: 700,
            color: 'var(--text-primary)',
            letterSpacing: '0.04em',
            lineHeight: '16px'
          }}
        >
          {label}
        </span>
        <span
          style={{
            fontFamily: 'var(--font-ui)',
            fontSize: '10.5px',
            color: 'var(--text-secondary)',
            width: '100%',
            minHeight: '28px',
            display: '-webkit-box',
            WebkitLineClamp: 2,
            WebkitBoxOrient: 'vertical',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            wordBreak: 'break-word',
            padding: '0 2px',
            lineHeight: '14px',
            boxSizing: 'border-box'
          }}
          title={subtitle}
        >
          {subtitle}
        </span>
      </div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '5px',
          flexWrap: 'wrap',
          width: '100%'
        }}
      >
        {chips.map((chip, idx) => (
          <span
            key={idx}
            className="tabular-nums font-mono"
            style={{
              padding: '3px 7px',
              borderRadius: '6px',
              backgroundColor: 'var(--control-chip-bg)',
              border: '1px solid var(--surface-glass-border)',
              fontFamily: 'var(--font-mono)',
              fontSize: '10px',
              fontWeight: 500,
              color: 'var(--text-secondary)',
              whiteSpace: 'nowrap'
            }}
          >
            {chip}
          </span>
        ))}
      </div>
    </div>
  )
}

function formatNetSpeed(kbps: number): string {
  if (kbps >= 1024) {
    return `${(kbps / 1024).toFixed(1)} MB/s`
  }
  return `${kbps} KB/s`
}

export const StatsWidget: React.FC = () => {
  const systemStats = useIslandStore((s) => s.systemStats)
  const [activeTimeframe, setActiveTimeframe] = useState<Timeframe>('5m')
  const [sortBy, setSortBy] = useState<'RAM' | 'CPU'>('RAM')

  // CPU
  const cpuUsage = systemStats?.cpuUsage ?? 0
  const cpuModel = systemStats?.cpuModel ?? 'Processor'
  const cpuFreq = systemStats?.cpuFreqGhz ?? 0
  const procCount = systemStats?.processCount ?? 0

  // GPU
  const gpuUsage = systemStats?.gpuUsage ?? null
  const gpuModel = systemStats?.gpuModel ?? 'GPU'
  const vramUsed = systemStats?.vramUsedGb ?? null
  const vramTotal = systemStats?.vramTotalGb ?? null

  const gpuChips = useMemo(() => {
    if (vramUsed !== null && vramTotal !== null) {
      return [`${vramUsed} / ${vramTotal} GB`]
    }
    if (vramTotal !== null) {
      return [`${vramTotal} GB`]
    }
    return ['Unavailable']
  }, [vramUsed, vramTotal])

  // RAM
  const memUsed = systemStats?.memoryUsedGb ?? 0
  const memTotal = systemStats?.memoryTotalGb ?? 0
  const memPercent = systemStats?.memoryPercent ?? (memTotal > 0 ? Math.round((memUsed / memTotal) * 100) : 0)
  const memFree = Math.max(0, Math.round((memTotal - memUsed) * 10) / 10)

  // Secondary metrics
  const diskUsed = systemStats?.diskUsedGb ?? 0
  const diskTotal = systemStats?.diskTotalGb ?? 0
  const netDown = formatNetSpeed(systemStats?.netDownloadKbps ?? 0)
  const netUp = formatNetSpeed(systemStats?.netUploadKbps ?? 0)
  const uptime = systemStats?.uptimeFormatted ?? '--'

  // Top Apps
  const topApps = useMemo(() => {
    const list = systemStats?.topApps ?? []
    return [...list].sort((a, b) =>
      sortBy === 'RAM' ? b.ramPercent - a.ramPercent : b.cpuPercent - a.cpuPercent
    )
  }, [systemStats?.topApps, sortBy])

  // Rolling CPU telemetry buffer for Load History sparkline (ref-backed to avoid double renders per tick)
  const historyStatsRef = useRef<{ last: typeof systemStats; buf: number[] }>({
    last: systemStats,
    buf: systemStats ? [systemStats.cpuUsage] : []
  })
  if (systemStats && systemStats !== historyStatsRef.current.last) {
    historyStatsRef.current.last = systemStats
    const next = [...historyStatsRef.current.buf, systemStats.cpuUsage]
    historyStatsRef.current.buf = next.length > 20 ? next.slice(next.length - 20) : next
  }

  const historyPoints = useMemo(() => {
    const historyBuffer = historyStatsRef.current.buf
    if (historyBuffer.length >= 20) return historyBuffer
    const padCount = 20 - historyBuffer.length
    const firstVal = historyBuffer[0] ?? cpuUsage
    const padded = Array(padCount).fill(firstVal)
    return [...padded, ...historyBuffer]
  }, [systemStats, cpuUsage])

  const polylineStr = historyPoints
    .map((p, idx) => {
      const x = historyPoints.length > 1 ? (idx / (historyPoints.length - 1)) * 300 : 150
      const y = 66 - (Math.min(100, Math.max(0, p)) / 100) * 58
      return `${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')

  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1.54fr) minmax(0, 1fr)',
        gap: '12px',
        width: '100%',
        maxWidth: '840px',
        margin: '0 auto',
        padding: '2px 0',
        boxSizing: 'border-box',
        userSelect: 'none'
      }}
    >
      {/* Left Column: Prominent Metric Cards & System Rail */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', minWidth: 0 }}>
        {/* Row 1: Three distinct circular usage cards (CPU, GPU, RAM) */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, 1fr)',
            gap: '10px'
          }}
        >
          {/* CPU Card */}
          <StatMetricCard
            percentage={cpuUsage}
            color="#EAB308"
            label="CPU"
            subtitle={cpuModel}
            chips={[`${cpuFreq} GHz`, `${procCount} proc`]}
          />

          {/* GPU Card */}
          <StatMetricCard
            percentage={gpuUsage}
            color="#C084FC"
            label="GPU"
            subtitle={gpuModel}
            chips={gpuChips}
          />

          {/* RAM Card */}
          <StatMetricCard
            percentage={memPercent}
            color="#4ADE80"
            label="RAM"
            subtitle={`${memUsed} / ${memTotal} GB`}
            chips={[`${memFree} GB free`]}
          />
        </div>

        {/* Row 2: Secondary horizontal cards (Disk C:, Network, Up Time) */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, 1fr)',
            gap: '10px'
          }}
        >
          {/* Disk C: */}
          <div
            style={{
              height: '60px',
              padding: '10px 12px',
              borderRadius: '12px',
              clipPath: 'inset(0 round 12px)',
              isolation: 'isolate',
              background: 'var(--surface-glass)',
              border: '1px solid var(--surface-glass-border)',
              boxShadow: 'var(--surface-glass-shadow)',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              minWidth: 0,
              boxSizing: 'border-box'
            }}
          >
            <span style={{ fontFamily: 'var(--font-ui)', fontSize: '10.5px', fontWeight: 600, color: 'var(--text-secondary)', letterSpacing: '0.01em' }}>
              Disk C:
            </span>
            <span
              className="tabular-nums font-mono"
              style={{
                fontFamily: 'var(--font-mono)',
                fontSize: '12.5px',
                fontWeight: 700,
                color: 'var(--text-primary)',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis'
              }}
            >
              {diskUsed} / {diskTotal} GB
            </span>
          </div>

          {/* Network */}
          <div
            style={{
              height: '60px',
              padding: '10px 12px',
              borderRadius: '12px',
              clipPath: 'inset(0 round 12px)',
              isolation: 'isolate',
              background: 'var(--surface-glass)',
              border: '1px solid var(--surface-glass-border)',
              boxShadow: 'var(--surface-glass-shadow)',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              minWidth: 0,
              boxSizing: 'border-box'
            }}
          >
            <span style={{ fontFamily: 'var(--font-ui)', fontSize: '10.5px', fontWeight: 600, color: 'var(--text-secondary)', letterSpacing: '0.01em' }}>
              Network
            </span>
            <div
              className="tabular-nums font-mono"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                fontFamily: 'var(--font-mono)',
                fontSize: '11.5px',
                fontWeight: 700,
                color: 'var(--text-primary)',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis'
              }}
              title={`Download ${netDown} · Upload ${netUp}`}
            >
              <span><span style={{ color: '#4ADE80' }}>↓</span> {netDown}</span>
              <span><span style={{ color: '#60A5FA' }}>↑</span> {netUp}</span>
            </div>
          </div>

          {/* Up Time */}
          <div
            style={{
              height: '60px',
              padding: '10px 12px',
              borderRadius: '12px',
              clipPath: 'inset(0 round 12px)',
              isolation: 'isolate',
              background: 'var(--surface-glass)',
              border: '1px solid var(--surface-glass-border)',
              boxShadow: 'var(--surface-glass-shadow)',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              minWidth: 0,
              boxSizing: 'border-box'
            }}
          >
            <span style={{ fontFamily: 'var(--font-ui)', fontSize: '10.5px', fontWeight: 600, color: 'var(--text-secondary)', letterSpacing: '0.01em' }}>
              Up Time
            </span>
            <span
              className="tabular-nums font-mono"
              style={{
                fontFamily: 'var(--font-mono)',
                fontSize: '12.5px',
                fontWeight: 700,
                color: 'var(--text-primary)',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis'
              }}
            >
              {uptime}
            </span>
          </div>
        </div>
      </div>

      {/* Right Column: Top Apps & Load History */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', minWidth: 0 }}>
        {/* Top Apps Card */}
        <div
          style={{
            height: '156px',
            padding: '12px 14px',
            borderRadius: '14px',
            clipPath: 'inset(0 round 14px)',
            isolation: 'isolate',
            background: 'var(--surface-glass)',
            border: '1px solid var(--surface-glass-border)',
            boxShadow: 'var(--surface-glass-shadow)',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            minWidth: 0,
            boxSizing: 'border-box'
          }}
        >
          {/* Header with Sort Toggle */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
            <span style={{ fontFamily: 'var(--font-ui)', fontSize: '11.5px', fontWeight: 600, color: 'var(--text-primary)' }}>
              Top Apps · {sortBy}
            </span>
            <button
              onClick={() => setSortBy(sortBy === 'RAM' ? 'CPU' : 'RAM')}
              aria-label={`Sort top apps by ${sortBy === 'RAM' ? 'CPU' : 'RAM'}`}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
                background: 'var(--control-chip-bg)',
                border: '1px solid var(--surface-glass-border)',
                borderRadius: '6px',
                fontFamily: 'var(--font-ui)',
                fontSize: '10px',
                fontWeight: 600,
                color: 'var(--text-accent, var(--hitodama-accent, #D7B56D))',
                cursor: 'pointer',
                padding: '2px 7px',
                flexShrink: 0
              }}
            >
              <ArrowUpDown size={10} />
              <span>{sortBy === 'RAM' ? 'CPU' : 'RAM'}</span>
            </button>
          </div>

          {/* Process List with letter badges and progress bars */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', minWidth: 0 }}>
            {topApps.length === 0 ? (
              <span
                style={{
                  fontSize: '10.5px',
                  color: 'var(--text-muted)',
                  fontStyle: 'italic',
                  padding: '16px 0',
                  textAlign: 'center'
                }}
              >
                Sampling Windows processes...
              </span>
            ) : (
              topApps.slice(0, 4).map((app) => (
                <div key={app.name} style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: 0 }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '8px',
                      fontSize: '11px',
                      lineHeight: '15px',
                      minWidth: 0
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '7px', flex: 1, minWidth: 0 }}>
                      <span
                        style={{
                          width: '15px',
                          height: '15px',
                          borderRadius: '4px',
                          backgroundColor: 'var(--control-chip-bg)',
                          border: '1px solid var(--surface-glass-border)',
                          color: 'var(--text-primary)',
                          fontSize: '9px',
                          fontWeight: 600,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0
                        }}
                      >
                        {app.name.charAt(0).toUpperCase()}
                      </span>
                      <span
                        style={{
                          fontFamily: 'var(--font-ui)',
                          color: 'var(--text-primary)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          minWidth: 0
                        }}
                        title={app.name}
                      >
                        {app.name}
                      </span>
                    </div>
                    <span
                      className="tabular-nums font-mono"
                      style={{
                        fontFamily: 'var(--font-mono)',
                        color: 'var(--text-secondary)',
                        fontWeight: 600,
                        fontSize: '10.5px',
                        flexShrink: 0
                      }}
                    >
                      {sortBy === 'RAM'
                        ? app.memFormatted || `${app.ramPercent}%`
                        : `${app.cpuPercent}%`}
                    </span>
                  </div>
                  {/* Subtle horizontal progress bar */}
                  <div
                    style={{
                      width: '100%',
                      height: '3px',
                      borderRadius: '2px',
                      backgroundColor: 'var(--slider-track-bg)',
                      overflow: 'hidden'
                    }}
                  >
                    <div
                      style={{
                        width: `${Math.min(100, sortBy === 'RAM' ? app.ramPercent : app.cpuPercent * 3)}%`,
                        height: '100%',
                        backgroundColor: app.color || '#4ADE80',
                        borderRadius: '2px',
                        transition: 'width 300ms ease'
                      }}
                    />
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Load History Card */}
        <div
          style={{
            height: '104px',
            padding: '10px 14px 12px 14px',
            borderRadius: '14px',
            clipPath: 'inset(0 round 14px)',
            isolation: 'isolate',
            background: 'var(--surface-glass)',
            border: '1px solid var(--surface-glass-border)',
            boxShadow: 'var(--surface-glass-shadow)',
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
            minWidth: 0,
            boxSizing: 'border-box'
          }}
        >
          {/* Header & Timeframe selector */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
            <span style={{ fontFamily: 'var(--font-ui)', fontSize: '11.5px', fontWeight: 600, color: 'var(--text-primary)' }}>
              Load History
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: '3px', flexShrink: 0 }}>
              {TIMEFRAMES.map((tf) => {
                const isSelected = activeTimeframe === tf
                return (
                  <button
                    key={tf}
                    onClick={() => setActiveTimeframe(tf)}
                    aria-pressed={isSelected}
                    style={{
                      padding: '2px 7px',
                      borderRadius: '6px',
                      border: isSelected
                        ? '1px solid var(--surface-active-border)'
                        : '1px solid transparent',
                      fontFamily: 'var(--font-mono)',
                      fontSize: '9.5px',
                      fontWeight: 600,
                      cursor: 'pointer',
                      background: isSelected
                        ? 'var(--surface-active-glass)'
                        : 'var(--surface-glass-subtle)',
                      color: isSelected
                        ? 'var(--text-accent, var(--hitodama-accent, #D7B56D))'
                        : 'var(--text-secondary)',
                      transition: 'background 150ms ease, border-color 150ms ease, color 150ms ease'
                    }}
                  >
                    {tf}
                  </button>
                )
              })}
            </div>
          </div>

          {/* SVG Sparkline Area Chart */}
          <div style={{ width: '100%', flex: 1, minHeight: '56px', position: 'relative' }}>
            <svg
              width="100%"
              height="100%"
              viewBox="0 0 300 70"
              preserveAspectRatio="none"
              style={{ display: 'block', overflow: 'visible' }}
            >
              <defs>
                <linearGradient id="chartGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--hitodama-accent, #D7B56D)" stopOpacity="0.35" />
                  <stop offset="100%" stopColor="var(--hitodama-accent, #D7B56D)" stopOpacity="0.0" />
                </linearGradient>
              </defs>
              <line x1="0" y1="18" x2="300" y2="18" stroke="var(--divider-subtle)" strokeDasharray="3 3" />
              <line x1="0" y1="42" x2="300" y2="42" stroke="var(--divider-subtle)" strokeDasharray="3 3" />
              <polygon points={`0,68 ${polylineStr} 300,68`} fill="url(#chartGrad)" />
              <polyline
                points={polylineStr}
                fill="none"
                stroke="var(--hitodama-accent, #D7B56D)"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
        </div>
      </div>
    </div>
  )
}

export default StatsWidget
