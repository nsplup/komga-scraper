import { test } from 'node:test'
import assert from 'node:assert/strict'

import { parseCliArgs, CliArgsError } from '../src/cli/args.js'

test('parseCliArgs：无参数时全部为未指定', () => {
  assert.deepEqual(parseCliArgs([]), {
    help: false,
    partial: false,
    update: null,
    list: null,
    force: null,
    reset: null,
    forceUpdate: null,
  })
})

test('parseCliArgs：裸 flag 表示未带参数', () => {
  const args = parseCliArgs(['--force', '--update', '--list', '--reset', '--force-update'])
  assert.deepEqual(args.force, [])
  assert.deepEqual(args.update, [])
  assert.deepEqual(args.list, [])
  assert.deepEqual(args.reset, [])
  assert.deepEqual(args.forceUpdate, [])
})

test('parseCliArgs：多值需重复 flag', () => {
  const args = parseCliArgs(['--force', 'A', '--force', 'B', '--update', 'madb', '--update', 'bangumi'])
  assert.deepEqual(args.force, ['A', 'B'])
  assert.deepEqual(args.update, ['madb', 'bangumi'])
})

test('parseCliArgs：--force A --force 混用时裸出现不产生值', () => {
  assert.deepEqual(parseCliArgs(['--force', 'A', '--force']).force, ['A'])
})

test('parseCliArgs：--force= 形式', () => {
  assert.deepEqual(parseCliArgs(['--update=madb']).update, ['madb'])
})

test('parseCliArgs：布尔选项与 help', () => {
  const args = parseCliArgs(['--partial'])
  assert.equal(args.partial, true)
  assert.equal(args.help, false)

  assert.equal(parseCliArgs(['--help']).help, true)
  assert.equal(parseCliArgs(['-h']).help, true)
})

test('parseCliArgs：未知选项抛 CliArgsError', () => {
  assert.throws(() => parseCliArgs(['--unknown']), CliArgsError)
  assert.throws(() => parseCliArgs(['-x']), CliArgsError)
})

test('parseCliArgs：位置参数抛 CliArgsError', () => {
  assert.throws(() => parseCliArgs(['--force', 'A', 'B']), CliArgsError)
  assert.throws(() => parseCliArgs(['extra']), CliArgsError)
})

test('parseCliArgs：未知选项报错信息包含原始 flag', () => {
  try {
    parseCliArgs(['--nope'])
    assert.fail('应当抛出 CliArgsError')
  } catch (error) {
    assert.ok(error instanceof CliArgsError)
    assert.match(error.message, /--nope/)
  }
})
