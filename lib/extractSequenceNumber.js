export default function extractSequenceNumber (input) {
  switch (true) {
    case (/^vol\.[0-9]+/i).test(input):
      const fragment = input.slice(4)
      return parseInt(fragment)
    case (/^[0-9]+\s+.*/).test(input):
      const [number, title] = input.split(/\s+/)
      return parseInt(number)
    default:
      return 0
  }
}