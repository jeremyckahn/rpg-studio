/**
 * Yields the `data:` payloads of a server-sent event stream. Chunks may split a line, or a
 * character, anywhere.
 */
export async function* readEventData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let data: readonly string[] = []
  try {
    for (;;) {
      const { done, value } = await reader.read()
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true })
      // The end of the stream also ends its last line and event.
      const lines = (done ? `${buffer}\n\n` : buffer).split(/\r\n|\n|\r(?!$)/)
      buffer = lines.at(-1) ?? ''
      for (const line of lines.slice(0, -1)) {
        if (line === '') {
          if (data.length > 0) yield data.join('\n')
          data = []
        } else if (line.startsWith('data:')) {
          data = [...data, line.slice(5).replace(/^ /, '')]
        }
      }
      if (done) return
    }
  } finally {
    // Stopping early must also stop the download (and, at the other end, the model).
    await reader.cancel().catch(() => undefined)
  }
}
