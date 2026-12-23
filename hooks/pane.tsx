import type { Elements, RenderSurface } from 'claude-code'

import type { Row, Tally } from '../types'
import { figure, shellOf } from './figure'
import type { Outfit } from './figure'
import { ASKING } from './look'
import { tokensText } from './till'
import { cacheHint, dateText, kindsOf, KINDS, moneyText, sinceText, totalOf, troubleText, valueOf, valueText } from './tokens'
import type { Details } from './tokens'

export type PaneData = {
  isTerminal: boolean
  outfit: Outfit
  moves: boolean
  cache: string
  counts: boolean
  tally: Tally | null
  details: Details | undefined
  session: string
  isWide: boolean
  onWide: () => unknown
}

const dollars = (rows: readonly Row[]): string => {
  const v = valueOf(rows)
  return v.usd ? moneyText(v.usd) : ''
}

/** The till's pane: the cache, this chat, this project, its biggest chats, and all projects on request. */
export function drawPane(elements: Elements[RenderSurface], d: PaneData) {
  const { Box, Text, Button } = elements
  const t = d.tally
  const trouble = d.counts ? troubleText(t) : 'Der Token-Zähler ist ausgeschaltet. Du findest ihn in den Einstellungen dieser Mod.'
  const chat = t ? [...t.main, ...t.sub] : []

  const bar = (share: number) => (
    <Box width="100%" height={d.isTerminal ? 1 : 0.3} backgroundColor={d.isTerminal ? 'userMessageBackground' : 'promptBorder'}>
      <Box width={`${Math.max(1, Math.min(100, Math.round(100 * share)))}%`} height={d.isTerminal ? 1 : 0.3} backgroundColor={shellOf(d.outfit.tone).base} />
    </Box>
  )
  const line = (key: string, name: string, rows: readonly Row[], most: number, note = '') => (
    <Box key={key} flexDirection="column">
      <Box flexDirection="row" justifyContent="space-between" gap={2}>
        <Box flexShrink={1}><Text wrap="truncate">{name}{note !== '' && <Text dimColor>{` · ${note}`}</Text>}</Text></Box>
        <Box flexShrink={0}><Text tabular>{tokensText(totalOf(rows))}<Text dimColor>{dollars(rows) && ` · ${dollars(rows)}`}</Text></Text></Box>
      </Box>
      {bar(most ? totalOf(rows) / most : 0)}
    </Box>
  )
  const split = (rows: readonly Row[]) => {
    const [kinds, value, total] = [kindsOf(rows), valueOf(rows).kinds, totalOf(rows)]
    return KINDS.map(k => (
      <Box key={`art:${k.key}`} flexDirection="column">
        <Box flexDirection="row" justifyContent="space-between" gap={2}>
          <Box flexShrink={1}><Text wrap="truncate">{k.label}</Text></Box>
          <Box flexShrink={0}><Text tabular>{tokensText(kinds[k.key])}<Text dimColor>{value[k.key] ? ` · ${moneyText(value[k.key])}` : ''}</Text></Text></Box>
        </Box>
        {bar(total ? kinds[k.key] / total : 0)}
      </Box>
    ))
  }
  const { chats = [], chatCount = 0, projects = [], projectCount = 0 } = d.details ?? {}
  const subs = t ? totalOf(t.sub) : 0

  return (
    <Box flexDirection="column" gap={1}>
      <Box flexDirection="row" alignItems="center" gap={1}>
        {'Svg' in elements ? <elements.Svg source={figure(ASKING, d.outfit, d.moves)} alt="Eine Krabbe an der Kasse" width={90} height={72} isInteractive /> : <Text color={shellOf(d.outfit.tone).base}>▟█▙</Text>}
        <Box flexDirection="column" flexShrink={1}>
          <Text dimColor>{d.cache}</Text>
        </Box>
      </Box>
      {trouble !== '' && <Text>{trouble}</Text>}
      {trouble === '' && t && (
        <Box flexDirection="column">
          <Text dimColor>Dieser Chat</Text>
          <Text size="heading" weight="semibold">{`${tokensText(totalOf(chat))} Tokens`}</Text>
          {subs > 0 && <Text dimColor>{`Davon ${tokensText(subs)} von Unteragenten`}</Text>}
          {chat.length > 0 && <Text dimColor>{valueText(valueOf(chat))}</Text>}
        </Box>
      )}
      {trouble === '' && t && (
        <Box flexDirection="column" gap={1}>
          <Box flexDirection="column">
            <Text dimColor>Dieses Projekt</Text>
            <Text size="heading" weight="semibold">{`${tokensText(totalOf(t.project))} Tokens`}</Text>
            <Text dimColor>{sinceText(t)}</Text>
            <Text dimColor>{valueText(valueOf(t.project))}</Text>
          </Box>
          <Box flexDirection="column">{split(t.project)}</Box>
          {cacheHint(t.project) !== '' && <Text>{cacheHint(t.project)}</Text>}
        </Box>
      )}
      {trouble === '' && chats.length > 0 && (
        <Box flexDirection="column">
          <Text bold>{chatCount > chats.length ? `Die ${chats.length} grössten von ${chatCount} Chats` : 'Chats in diesem Projekt'}</Text>
          {chats.map(c => line(`chat:${c.id}`, c.title || `Chat vom ${dateText(c.last)}`, c.rows, totalOf(chats[0]?.rows ?? []), c.id === d.session ? 'dieser' : ''))}
        </Box>
      )}
      {trouble === '' && projects.length > 0 && (
        <Box flexDirection="column" gap={1}>
          <Box flexDirection="row" flexWrap="wrap" gap={1}>
            <Button key="projekte" onPress={() => d.onWide()}>{d.isWide ? 'Alle Projekte ausblenden' : `Alle Projekte zeigen (${projectCount})`}</Button>
          </Box>
          {d.isWide && (
            <Box flexDirection="column">
              {projectCount > projects.length && <Text dimColor>{`Die ${projects.length} grössten`}</Text>}
              {projects.map(p => line(`projekt:${p.id}`, p.name || 'Projekt ohne gespeicherte Chats', p.rows, totalOf(projects[0]?.rows ?? []), p.isOwn ? 'dieses' : ''))}
              {t?.hasRest && <Text dimColor>Weitere Projekte werden noch gezählt.</Text>}
            </Box>
          )}
        </Box>
      )}
      {trouble === '' && t && t.since > 0 && <Text dimColor>{`Gezählt aus den Protokollen auf diesem Gerät. Was Claude Code vor dem ${dateText(t.since)} schon gelöscht hatte, fehlt.`}</Text>}
    </Box>
  )
}
