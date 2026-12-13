import { AppSearchMatch, DiscoveredApp } from './types'

function boundedEditDistance(a: string, b: string, maxDist: number): number {
  const m = a.length
  const n = b.length
  if (Math.abs(m - n) > maxDist) return maxDist + 1
  const prev = new Array<number>(n + 1)
  const curr = new Array<number>(n + 1)
  for (let j = 0; j <= n; j++) prev[j] = j

  for (let i = 1; i <= m; i++) {
    curr[0] = i
    let rowMin = curr[0]
    const ca = a.charCodeAt(i - 1)
    for (let j = 1; j <= n; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1
      let val = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost)
      if (
        i > 1 &&
        j > 1 &&
        ca === b.charCodeAt(j - 2) &&
        a.charCodeAt(i - 2) === b.charCodeAt(j - 1)
      ) {
        val = Math.min(val, prev[j - 1])
      }
      curr[j] = val
      if (val < rowMin) rowMin = val
    }
    if (rowMin > maxDist) return maxDist + 1
    for (let j = 0; j <= n; j++) prev[j] = curr[j]
  }
  return prev[n]
}

function subsequenceScore(query: string, target: string): number {
  let qi = 0
  let gaps = 0
  let lastIdx = -1
  let startsOnBoundary = false
  for (let ti = 0; ti < target.length && qi < query.length; ti++) {
    if (target[ti] === query[qi]) {
      if (qi === 0 && (ti === 0 || /[\s._-]/.test(target[ti - 1]))) {
        startsOnBoundary = true
      }
      if (lastIdx !== -1) gaps += ti - lastIdx - 1
      lastIdx = ti
      qi++
    }
  }
  if (qi !== query.length) return -1
  if (gaps > query.length * 4) return -1
  return 280 - Math.min(180, gaps * 12) + (startsOnBoundary ? 40 : 0)
}

/**
 * Windows Start-style intelligent app search supporting partial names,
 * executable names/stems, aliases, abbreviations, and typo tolerance.
 */
export function searchApps(apps: DiscoveredApp[], rawQuery: string): AppSearchMatch[] {
  const q = rawQuery.trim().toLowerCase()
  if (!q) {
    return apps.map((appItem) => ({
      app: appItem,
      score: 0,
      matchReason: 'All'
    }))
  }

  const qStrip = q.replace(/\.exe$/i, '')
  const qCompact = qStrip.replace(/[^a-z0-9]/g, '')
  const matches: AppSearchMatch[] = []

  for (const item of apps) {
    const nameLower = item.name.toLowerCase()
    const words = nameLower.split(/[\s._\-/()]+/).filter(Boolean)
    const acronym = words.map((w) => w[0]).join('')
    const exeNameLower = (item.exeName || '').toLowerCase()
    const exeStemLower = exeNameLower.replace(/\.exe$/i, '')
    const aliases = (item.aliases || []).map((a) => a.toLowerCase())

    let baseScore = -1
    let matchReason = ''

    if (nameLower === q) {
      baseScore = item.isStandaloneExe ? 995 : 1060
      matchReason = 'Exact name'
    } else if (exeNameLower && exeNameLower === q) {
      baseScore = 1020
      matchReason = 'Exact executable'
    } else if ((exeStemLower && exeStemLower === qStrip) || aliases.includes(qStrip)) {
      baseScore = 990
      matchReason = exeStemLower === qStrip ? 'Executable match' : 'Alias match'
    } else if (nameLower.startsWith(q)) {
      baseScore = 880
      matchReason = 'Name prefix'
    } else if (words.some((w) => w.startsWith(q))) {
      baseScore = 810
      matchReason = 'Word prefix'
    } else if (exeStemLower.startsWith(qStrip) || aliases.some((al) => al.startsWith(qStrip))) {
      baseScore = 760
      matchReason = 'Executable prefix'
    } else if (qCompact.length >= 2 && acronym.startsWith(qCompact)) {
      baseScore = 660
      matchReason = 'Abbreviation'
    } else if (nameLower.includes(q)) {
      baseScore = 580
      matchReason = 'Partial name'
    } else if (exeNameLower.includes(qStrip) || aliases.some((al) => al.includes(qStrip))) {
      baseScore = 520
      matchReason = 'Executable match'
    } else if (qStrip.length >= 3) {
      const maxEdits = qStrip.length >= 6 ? 2 : 1
      const tokensToCheck = [...words, exeStemLower, ...aliases].filter(Boolean)
      let bestFuzzy = -1

      for (const tok of tokensToCheck) {
        if (tok.length >= 3) {
          const dist = boundedEditDistance(qStrip, tok, maxEdits)
          if (dist <= maxEdits) {
            bestFuzzy = Math.max(bestFuzzy, 390 - dist * 75)
          }
          if (tok.length > qStrip.length + 1) {
            const prefDist = boundedEditDistance(qStrip, tok.slice(0, qStrip.length), 1)
            if (prefDist <= 1) {
              bestFuzzy = Math.max(bestFuzzy, 350)
            }
          }
        }
      }

      if (bestFuzzy < 0 && qCompact.length >= 3) {
        const sub = subsequenceScore(qCompact, nameLower)
        if (sub > 0) bestFuzzy = sub
      }

      if (bestFuzzy > 0) {
        baseScore = bestFuzzy
        matchReason = 'Fuzzy match'
      }
    }

    if (baseScore > 0) {
      const installBonus = item.isStandaloneExe ? 0 : 80
      const starBonus = item.starred ? 25 : 0
      const usageBonus = Math.min(35, (item.launchCount || 0) * 3)
      const lengthPenalty = Math.min(18, item.name.length * 0.2)
      const finalScore = baseScore + installBonus + starBonus + usageBonus - lengthPenalty
      matches.push({ app: item, score: finalScore, matchReason })
    }
  }

  matches.sort((a, b) => b.score - a.score || a.app.name.localeCompare(b.app.name))
  if (matches.length > 0) {
    matches[0].isBestMatch = true
  }
  return matches
}
