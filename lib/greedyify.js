import isNonEmptyString from "./isNonEmptyString.js"

export default function greedyify (input) {
  if (!isNonEmptyString(input)) {
    return input
  }
  return input.replace(/[\p{P}\p{Z}\p{S}]+/gu, '.+')
}