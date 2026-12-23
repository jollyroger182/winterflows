import { afterEach, expect, mock, test } from 'bun:test'
import CronExpressionParser from 'cron-parser'

const currentDate = new Date('2027-01-01T00:00:00Z')
const options = { currentDate, tz: 'UTC' }

test('duplicate zero fields are rejected by the patched dependency', () => {
  expect(() => CronExpressionParser.parse('0,0 9 * * MON', options)).toThrow()
})

test('an nth-weekday schedule runs on the second Monday in UTC', () => {
  const expression = CronExpressionParser.parse('0 9 * * MON#2', options)
  expect(expression.next().toISOString()).toBe('2027-01-11T09:00:00.000Z')
  expect(expression.next().toISOString()).toBe('2027-02-08T09:00:00.000Z')
})

const realDateNow = Date.now
const realTimeout = globalThis.setTimeout
const realWarn = console.warn

afterEach(() => {
  Date.now = realDateNow
  globalThis.setTimeout = realTimeout
  console.warn = realWarn
})

test('cron polling skips blank rows, isolates invalid rows, and retries edits', async () => {
  const stop = new Error('stop test poll')
  const scheduled: number[] = []
  const warnings: unknown[][] = []
  const row = (id: number, val_string: string | null) => ({ id, val_string })
  const valid = '0 * * * *'
  const invalid = 'not a cron expression'
  const editedInvalid = 'also not a cron expression'
  const blank = [row(3, ''), row(4, null), row(5, '  \t  ')]
  const batches = [
    [row(1, invalid), row(2, valid), ...blank],
    [row(1, invalid), row(2, valid), ...blank],
    [row(1, editedInvalid), row(2, valid), ...blank],
    [row(1, valid), row(2, valid), ...blank],
    [row(1, editedInvalid), ...blank],
  ]
  let polls = 0
  mock.module('../database/triggers', () => ({
    deleteTriggerById: () => undefined,
    getTriggersByType: async () => {
      if (polls === batches.length) throw stop
      return batches[polls++]
    },
    getTriggersWhere: async () => [],
  }))
  mock.module('./functions', () => ({
    executeTriggerFunction: (trigger: { id: number }) => scheduled.push(trigger.id),
  }))

  const start = Date.UTC(2027, 0, 1, 10, 13)
  Date.now = () => start
  const { cronTriggerTask } = await import('./task')
  Date.now = () => start + (3 + polls) * 3_600_000
  globalThis.setTimeout = ((resolve: () => void) =>
    queueMicrotask(resolve)) as typeof setTimeout
  console.warn = (...args) => { warnings.push(args) }

  await expect(cronTriggerTask()).rejects.toBe(stop)
  expect(scheduled).toEqual([2, 2, 2, 1, 2])
  expect(warnings).toEqual(
    Array.from({ length: 3 }, () => ['Skipping cron trigger with invalid schedule:', 1])
  )
})
