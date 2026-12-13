export interface TodoItem {
  id: string
  text: string
  completed: boolean
}

export interface DeletedTodoEntry {
  item: TodoItem
  index: number
}

export const TODOS_STORAGE_KEY = 'hitodama_todos'

export const DEFAULT_TODOS: TodoItem[] = [
  { id: '1', text: 'Subscribe to Otism', completed: true },
  { id: '2', text: 'Call Mom', completed: false },
  { id: '3', text: 'Gym 6:00 PM', completed: false }
]

export function deduplicateTodos(items: TodoItem[]): TodoItem[] {
  const seen = new Set<string>()
  const result: TodoItem[] = []
  for (const item of items) {
    if (!item || typeof item.id !== 'string' || typeof item.text !== 'string') continue
    const cleanId = item.id.trim()
    const cleanText = item.text.trim()
    if (!cleanId || !cleanText || seen.has(cleanId)) continue
    seen.add(cleanId)
    result.push({
      id: cleanId,
      text: cleanText,
      completed: Boolean(item.completed)
    })
  }
  return result
}

export function loadPersistedTodos(raw: string | null): TodoItem[] {
  if (raw === null || raw === undefined) {
    return DEFAULT_TODOS.map((item) => ({ ...item }))
  }
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) {
      return deduplicateTodos(parsed as TodoItem[])
    }
  } catch {
    // Fall back to defaults on corrupted storage
  }
  return DEFAULT_TODOS.map((item) => ({ ...item }))
}

export function createTodoItem(text: string): TodoItem {
  const cleanText = text.trim()
  return {
    id: `todo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    text: cleanText,
    completed: false
  }
}

export function addTodoItem(todos: TodoItem[], text: string): TodoItem[] {
  const cleanText = text.trim()
  if (!cleanText) return todos
  return deduplicateTodos([...todos, createTodoItem(cleanText)])
}

export function toggleTodoItem(todos: TodoItem[], id: string): TodoItem[] {
  return todos.map((t) => (t.id === id ? { ...t, completed: !t.completed } : t))
}

export function removeTodoItem(
  todos: TodoItem[],
  id: string
): { next: TodoItem[]; removed: DeletedTodoEntry | null } {
  const idx = todos.findIndex((t) => t.id === id)
  if (idx === -1) {
    return { next: todos, removed: null }
  }
  const removedItem = { ...todos[idx] }
  const next = [...todos.slice(0, idx), ...todos.slice(idx + 1)]
  return {
    next,
    removed: { item: removedItem, index: idx }
  }
}

export function restoreTodoItem(
  todos: TodoItem[],
  deleted: DeletedTodoEntry | null
): TodoItem[] {
  if (!deleted || !deleted.item) return todos
  if (todos.some((t) => t.id === deleted.item.id)) {
    return todos
  }
  const insertAt = Math.max(0, Math.min(deleted.index, todos.length))
  return [
    ...todos.slice(0, insertAt),
    { ...deleted.item },
    ...todos.slice(insertAt)
  ]
}

export function getTodoProgress(todos: TodoItem[]): {
  completedCount: number
  totalCount: number
  progressRatio: number
} {
  const totalCount = todos.length
  const completedCount = todos.reduce((acc, item) => (item.completed ? acc + 1 : acc), 0)
  const progressRatio = totalCount > 0 ? completedCount / totalCount : 0
  return { completedCount, totalCount, progressRatio }
}
