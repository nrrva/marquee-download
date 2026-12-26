import { Notification } from 'electron'
import type { Task } from '@shared/types'
import { all, get, run } from './db'
import { emit } from './events'

export const getTasks = (): Task[] =>
  all('SELECT * FROM tasks ORDER BY due IS NULL, due, time IS NULL, time, id')
    .map((r) => ({ id: r.id, title: r.title, due: r.due, time: r.time, repeat: r.repeat, doneAt: r.done_at }))

const changed = () => emit('tasks-changed', null)
const pad = (n: number) => String(n).padStart(2, '0')
const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

export function saveTask(task: Omit<Task, 'id' | 'doneAt'> & { id: number | null }): void {
  const title = task.title.trim()
  if (!title) throw new Error('Give the task a name.')
  const due = task.due || (task.time || task.repeat !== 'none' ? dayOf(new Date()) : null)
  if (task.id) run('UPDATE tasks SET title = ?, due = ?, time = ?, repeat = ?, reminded = 0 WHERE id = ?', title, due, task.time || null, task.repeat, task.id)
  else run('INSERT INTO tasks (title, due, time, repeat) VALUES (?, ?, ?, ?)', title, due, task.time || null, task.repeat)
  changed()
}

/** The first repeat after both the old date and today. */
export function nextDue(due: string, repeat: Task['repeat'], today = dayOf(new Date())): string {
  const [y, m, d] = due.split('-').map(Number)
  for (let n = 1; ; n++) {
    let next: Date
    if (repeat === 'day' || repeat === 'week') next = new Date(y, m - 1, d + n * (repeat === 'day' ? 1 : 7))
    else {
      const [year, month] = repeat === 'month' ? [y, m - 1 + n] : [y + n, m - 1]
      next = new Date(year, month, Math.min(d, new Date(year, month + 1, 0).getDate()))
    }
    if (dayOf(next) > today || n > 40_000) return dayOf(next)
  }
}

export function setTaskDone(id: number, done: boolean): void {
  const row = get('SELECT * FROM tasks WHERE id = ?', id)
  if (!row) return
  if (done && row.repeat !== 'none' && row.due) run('UPDATE tasks SET due = ?, reminded = 0 WHERE id = ?', nextDue(row.due, row.repeat), id)
  else run('UPDATE tasks SET done_at = ? WHERE id = ?', done ? Date.now() : null, id)
  changed()
}

export function deleteTask(id: number): void {
  run('DELETE FROM tasks WHERE id = ?', id)
  changed()
}

/** Shows a Windows notification when a timed task comes due while Marquee is open. */
export function startReminders(open: () => void): void {
  setInterval(() => {
    const now = new Date()
    const time = `${pad(now.getHours())}:${pad(now.getMinutes())}`
    for (const row of all('SELECT id, title FROM tasks WHERE done_at IS NULL AND reminded = 0 AND time IS NOT NULL AND due = ? AND time <= ?', dayOf(now), time)) {
      run('UPDATE tasks SET reminded = 1 WHERE id = ?', row.id)
      const note = new Notification({ title: row.title, body: 'Due now' })
      note.on('click', open)
      note.show()
    }
  }, 20_000)
}
