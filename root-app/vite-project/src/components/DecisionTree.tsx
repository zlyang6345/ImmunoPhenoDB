import { useMemo } from 'react'
import { Box, ButtonBase, Typography } from '@mui/material'

import type { GateCondition, Panel, PanelNode } from '../panel/panelModel'
import { BRAND } from '../theme'

/*
The decision tree of a panel, from left (all cells) to right (the gates). A click on a node chooses it; GatingPlot.tsx
then shows its gating plots. The tree itself comes from the package's model (tree_nodes() in panel_model.py); this file
only arranges and draws it.

  node     the condition that leads to it, its number of cells, and a bar with the share of each cell type
  line     the thicker, the more cells follow it
  end      the cell type of the gate, with its yield
*/

const NODE_WIDTH = 152, NODE_HEIGHT = 54      // px
const COLUMN_WIDTH = NODE_WIDTH + 36          // one column per split
const ROW_HEIGHT = NODE_HEIGHT + 12           // one row per end point
const END_LABEL_WIDTH = 170                   // cell type, on the right of an end point
const MIN_LINE = 1.5, MAX_LINE = 16           // px
const MARGIN = 4                              // room for the frame of a chosen node

const sum = (numbers: number[]) => numbers.reduce((total, number) => total + number, 0)

/** Share (0 to 1) as text. Only a share of exactly 0 or 1 is shown as 0% or 100%. */
export function percent(share: number): string {
  if (share > 0 && share < 0.01) return '< 1%'
  if (share < 1 && share > 0.99) return '> 99%'
  return `${Math.round(share * 100)}%`
}

/** Limit of a condition with one side, e.g. "> 9.2". */
const limitText = ({ above, upTo }: GateCondition) => (above !== null ? `> ${above.toFixed(1)}` : `≤ ${upTo!.toFixed(1)}`)

/** One condition as text, e.g. "CD19 > 9.2" or "8.1 < CD72 ≤ 9.3". `names`: short name of each antibody. */
export function conditionText({ antibody, above, upTo }: GateCondition, names: Map<string, string>): string {
  const name = names.get(antibody) ?? antibody
  if (above !== null && upTo !== null) return `${above.toFixed(1)} < ${name} ≤ ${upTo.toFixed(1)}`
  return `${name} ${limitText({ antibody, above, upTo })}`
}

/** Positions of the nodes from `node` back to the root, both included. */
export function pathToRoot(nodes: PanelNode[], node: number): number[] {
  const { parent } = nodes[node]
  return parent === null ? [node] : [node, ...pathToRoot(nodes, parent)]
}

interface Place { x: number; y: number }      // left edge and vertical middle, px

/** Place of every shown node: an end point has its own row, a split is in the middle of its shown children. */
function arrange(nodes: PanelNode[], isShown: boolean[]): { places: Map<number, Place>; width: number; height: number } {
  const places = new Map<number, Place>()
  let rows = 0
  let columns = 0
  const place = (node: number, depth: number): number => {
    const children = nodes.flatMap(({ parent }, i) => (parent === node && isShown[i] ? [i] : []))
    columns = Math.max(columns, depth + 1)
    const childrenY = children.map((child) => place(child, depth + 1))
    const y = children.length ? (childrenY[0] + childrenY[childrenY.length - 1]) / 2 : MARGIN + (rows++ + 0.5) * ROW_HEIGHT
    places.set(node, { x: MARGIN + depth * COLUMN_WIDTH, y })
    return y
  }
  place(0, 0)
  return { places, width: columns * COLUMN_WIDTH + END_LABEL_WIDTH, height: rows * ROW_HEIGHT + 2 * MARGIN }
}

interface DecisionTreeProps {
  panel: Panel
  names: Map<string, string>
  colours: string[]                           // colour of each class, (n_classes,)
  isShown: boolean[]                          // (n_nodes,); a node may only be shown if its parent is
  chosen: number
  onChoose: (node: number) => void
}

const DecisionTree = ({ panel, names, colours, isShown, chosen, onChoose }: DecisionTreeProps) => {
  const { nodes, classes } = panel
  const { places, width, height } = useMemo(() => arrange(nodes, isShown), [nodes, isShown])
  const onPath = new Set(pathToRoot(nodes, chosen))
  const nCells = sum(nodes[0].cells)

  /** Line from a node's parent to the node. */
  const line = (node: number) => {
    const to = places.get(node)!
    const from = places.get(nodes[node].parent!)!
    const x = from.x + NODE_WIDTH
    const middle = (x + to.x) / 2
    return (
      <path key={node} d={`M${x},${from.y} C${middle},${from.y} ${middle},${to.y} ${to.x},${to.y}`} fill="none"
        stroke={onPath.has(node) ? BRAND.ink : '#dcdcdc'}
        strokeWidth={Math.max(MIN_LINE, (MAX_LINE * sum(nodes[node].cells)) / nCells)} />
    )
  }
  const linked = [...places.keys()].filter((node) => nodes[node].parent !== null)

  return (
    // A deep tree scrolls sideways inside the card
    <Box sx={{ overflowX: 'auto', pb: 1 }}>
      <Box sx={{ position: 'relative', width, height }}>
        <svg width={width} height={height} style={{ position: 'absolute' }} aria-hidden>
          {/* the chosen path last, so it is on top */}
          {linked.filter((node) => !onPath.has(node)).map(line)}
          {linked.filter((node) => onPath.has(node)).map(line)}
        </svg>
        {[...places].sort(([a], [b]) => a - b).map(([node, { x, y }]) => {
          const { split, cells, class: endClass, yield: found } = nodes[node]
          const total = sum(cells)
          const title = split ? conditionText(split, names) : 'All cells'
          const label = classes.find(({ id }) => id === endClass)?.label
          const shares = classes.map((panelClass, i) => `${panelClass.label}: ${cells[i].toLocaleString('en-US')}`).join(', ')
          return (
            <Box key={node}>
              <ButtonBase
                onClick={() => onChoose(node)} disabled={split === null} aria-pressed={node === chosen}
                aria-label={`${title}, ${total} cells${label ? `, gate for ${label}` : ''}`} title={`${title}\n${shares}`}
                sx={{
                  position: 'absolute', left: x, top: y - NODE_HEIGHT / 2, width: NODE_WIDTH, height: NODE_HEIGHT,
                  px: 1.25, display: 'block', textAlign: 'left', bgcolor: BRAND.surface, borderRadius: '10px',
                  border: `1px solid ${onPath.has(node) ? BRAND.ink : '#d6d6d6'}`,
                  boxShadow: node === chosen ? `0 0 0 2px ${BRAND.ink}` : 'none',
                  '&:hover, &.Mui-focusVisible': { borderColor: BRAND.ink, bgcolor: BRAND.soft },
                }}
              >
                {/* a long name is cut off, but never the limit: it tells the node from its sibling */}
                <Box sx={{ display: 'flex', gap: '4px', '& p': { fontSize: 13, fontWeight: 600, lineHeight: 1.4 } }}>
                  <Typography noWrap>{split ? names.get(split.antibody) : title}</Typography>
                  {split && <Typography sx={{ flexShrink: 0 }}>{limitText(split)}</Typography>}
                </Box>
                <Typography noWrap sx={{ fontSize: 12, lineHeight: 1.4, color: BRAND.muted }}>
                  {total.toLocaleString('en-US')} cell{total === 1 ? '' : 's'}
                </Typography>
                <Box sx={{ display: 'flex', gap: '1px', height: 5, mt: '3px', borderRadius: '3px', overflow: 'hidden' }}>
                  {cells.map((count, i) => count > 0 && <Box key={i} sx={{ flex: `${count} 1 0`, bgcolor: colours[i] }} />)}
                </Box>
              </ButtonBase>
              {label && (
                <Box sx={{ position: 'absolute', left: x + NODE_WIDTH + 12, top: y - NODE_HEIGHT / 2, height: NODE_HEIGHT,
                  width: END_LABEL_WIDTH - 12, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                  <Typography noWrap title={label} sx={{ fontSize: 13, fontWeight: 600, lineHeight: 1.4 }}>{label}</Typography>
                  <Typography noWrap sx={{ fontSize: 12, lineHeight: 1.4, color: BRAND.muted }}>yield {percent(found!)}</Typography>
                </Box>
              )}
            </Box>
          )
        })}
      </Box>
    </Box>
  )
}

export default DecisionTree
