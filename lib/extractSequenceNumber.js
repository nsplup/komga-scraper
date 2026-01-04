export default function extractSequenceNumber (input) {
  let fragment, number, title
  switch (true) {
    case (/^vol\.[0-9]+/i).test(input):
      fragment = input.slice(4)
      return parseInt(fragment)
    case (/^[0-9]+\s+.*/).test(input):
      [number, title] = input.split(/\s+/)
      return parseInt(number)
    case (/After\sVol\.[0-9]+/i).test(input):
      fragment = input.slice(10)
      return parseInt(fragment) + 10000
    default:
      return 0
  }
}