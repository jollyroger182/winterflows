import { sql } from 'bun'
import {
  deleteTriggerById,
  getTriggersByType,
  getTriggersWhere,
} from '../database/triggers'
import { executeTriggerFunction } from './functions'
import CronExpressionParser from 'cron-parser'

export async function timeTriggerTask() {
  while (true) {
    const timerTriggers = await getTriggersWhere(
      sql`type = 'time' AND val_number < ${Date.now()}`
    )
    try {
      await Promise.all(timerTriggers.map((t) => deleteTriggerById(t.id)))
      for (const trigger of timerTriggers) {
        executeTriggerFunction(trigger)
      }
    } catch (e) {
      console.error('Failed to execute time triggers:', e)
    }
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
}

const startTime = Date.now()
const cronLastTriggerTime: Record<number, number> = {}

function getLastTriggerTime(triggerId: number) {
  return cronLastTriggerTime[triggerId] ?? startTime
}

export async function cronTriggerTask() {
  let previouslyInvalid = new Map<number, string>()
  while (true) {
    const triggers = await getTriggersByType('cron')
    const now = Date.now()
    const invalid = new Map<number, string>()

    for (const trigger of triggers) {
      const schedule = trigger.val_string
      if (!schedule?.trim()) continue

      let nextTime: number
      try {
        const expr = CronExpressionParser.parse(schedule, {
          currentDate: getLastTriggerTime(trigger.id),
          tz: 'UTC',
        })
        nextTime = expr.next().getTime()
      } catch {
        // One invalid saved schedule should not halt the rest of the worker.
        if (previouslyInvalid.get(trigger.id) !== schedule) {
          console.warn('Skipping cron trigger with invalid schedule:', trigger.id)
        }
        invalid.set(trigger.id, schedule)
        continue
      }
      if (nextTime < now) {
        cronLastTriggerTime[trigger.id] = now
        executeTriggerFunction(trigger)
      }
    }

    previouslyInvalid = invalid
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
}
