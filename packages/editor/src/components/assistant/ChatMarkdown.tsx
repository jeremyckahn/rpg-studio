import { Box, Link, Typography } from '@mui/material'
import { memo } from 'react'

import { type Inline, parseMarkdown } from './markdown.ts'

const InlineNodes = ({ nodes }: { nodes: readonly Inline[] }) =>
  nodes.map((node, index) => {
    switch (node.type) {
      case 'text':
        return node.text
      case 'code':
        return (
          <Box
            key={index}
            component="code"
            sx={{ px: 0.5, borderRadius: 0.5, bgcolor: 'action.hover', fontSize: '0.9em' }}
          >
            {node.text}
          </Box>
        )
      case 'strong':
        return (
          <strong key={index}>
            <InlineNodes nodes={node.children} />
          </strong>
        )
      case 'em':
        return (
          <em key={index}>
            <InlineNodes nodes={node.children} />
          </em>
        )
      case 'link':
        return (
          <Link key={index} href={node.href} target="_blank" rel="noopener noreferrer">
            <InlineNodes nodes={node.children} />
          </Link>
        )
    }
  })

export const CodeBlock = ({ text }: { text: string }) => (
  <Box
    component="pre"
    sx={{
      m: 0,
      p: 1,
      borderRadius: 1,
      bgcolor: 'action.hover',
      fontSize: 12,
      maxHeight: 280,
      overflow: 'auto',
      whiteSpace: 'pre-wrap',
      overflowWrap: 'anywhere',
    }}
  >
    {text}
  </Box>
)

/** What the assistant wrote. Memoised, because every streamed word redraws the list around it. */
export const ChatMarkdown = memo(function ChatMarkdown({ text }: { text: string }) {
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, overflowWrap: 'anywhere' }}>
      {parseMarkdown(text).map((block, index) => {
        switch (block.type) {
          case 'heading':
            return (
              <Typography key={index} variant="subtitle2">
                <InlineNodes nodes={block.children} />
              </Typography>
            )
          case 'paragraph':
            return (
              <Typography key={index} variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>
                <InlineNodes nodes={block.children} />
              </Typography>
            )
          case 'code':
            return <CodeBlock key={index} text={block.text} />
          case 'list':
            return (
              <Typography
                key={index}
                component={block.ordered ? 'ol' : 'ul'}
                variant="body2"
                sx={{ m: 0, pl: 2.5 }}
                {...(block.ordered ? { start: block.start } : {})}
              >
                {block.items.map((item, at) => (
                  <li key={at}>
                    <InlineNodes nodes={item} />
                  </li>
                ))}
              </Typography>
            )
        }
      })}
    </Box>
  )
})
