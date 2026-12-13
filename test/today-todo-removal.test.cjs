// Test Suite: Today Section Task Removal, Undo, Empty State & Persistence
const assert = require('assert')
const fs = require('fs')
const path = require('path')
const ts = require('typescript')
const vm = require('vm')

console.log('=== RUNNING TODAY TO-DO REMOVAL VERIFICATION SUITE ===\n')

function loadTodoModule() {
  const filePath = path.resolve(__dirname, '../src/shared/todoList.ts')
  const source = fs.readFileSync(filePath, 'utf8')
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020
    }
  }).outputText
  const mod = { exports: {} }
  vm.runInNewContext(transpiled, {
    module: mod,
    exports: mod.exports,
    Date,
    Math,
    JSON,
    Set,
    Array,
    String,
    Boolean
  })
  return mod.exports
}

const todo = loadTodoModule()
let passed = 0

function runTest(name, fn) {
  fn()
  console.log(`[PASS] ${name}`)
  passed++
}

runTest('Todo Removal Test 1: Adding, toggling, and calculating progress updates counters accurately', () => {
  let list = todo.loadPersistedTodos(null)
  assert.strictEqual(list.length, 3)

  list = todo.addTodoItem(list, 'Review PR #42')
  assert.strictEqual(list.length, 4, 'Added 4th task must be preserved')
  const added = list.find((t) => t.text === 'Review PR #42')
  assert(added && added.completed === false, 'New task starts uncompleted')

  list = todo.toggleTodoItem(list, added.id)
  const prog = todo.getTodoProgress(list)
  assert.strictEqual(prog.totalCount, 4)
  assert.strictEqual(prog.completedCount, 2)
  assert.strictEqual(prog.progressRatio, 0.5)
})

runTest('Todo Removal Test 2: Deleting individual task removes exact item by ID and updates counter', () => {
  let list = [
    { id: 'a', text: 'Call Mom', completed: false },
    { id: 'b', text: 'Call Mom', completed: true },
    { id: 'c', text: 'Gym 6:00 PM', completed: false }
  ]
  const res = todo.removeTodoItem(list, 'b')
  assert(res.removed, 'Must return removed entry')
  assert.strictEqual(res.removed.item.id, 'b')
  assert.strictEqual(res.removed.item.completed, true)
  assert.strictEqual(res.removed.index, 1)

  assert.deepStrictEqual(
    [...res.next.map((t) => t.id)],
    ['a', 'c'],
    'Only the targeted task ID must be removed'
  )
  const prog = todo.getTodoProgress(res.next)
  assert.strictEqual(prog.totalCount, 2)
  assert.strictEqual(prog.completedCount, 0)
})

runTest('Todo Removal Test 3: Undo restores original text, completion state, and position without duplicates', () => {
  const initial = [
    { id: '1', text: 'Task One', completed: false },
    { id: '2', text: 'Task Two', completed: true },
    { id: '3', text: 'Task Three', completed: false }
  ]
  const { next, removed } = todo.removeTodoItem(initial, '2')
  assert.strictEqual(next.length, 2)

  const restored = todo.restoreTodoItem(next, removed)
  assert.strictEqual(restored.length, 3)
  assert.strictEqual(restored[1].id, '2')
  assert.strictEqual(restored[1].text, 'Task Two')
  assert.strictEqual(restored[1].completed, true)

  const afterDoubleUndo = todo.restoreTodoItem(restored, removed)
  assert.strictEqual(afterDoubleUndo.length, 3, 'Must not insert duplicate task on repeat Undo')
})

runTest('Todo Removal Test 4: Deleting all tasks persists empty array cleanly across reload', () => {
  let list = todo.loadPersistedTodos(null)
  for (const item of [...list]) {
    list = todo.removeTodoItem(list, item.id).next
  }
  assert.strictEqual(list.length, 0)

  const serialized = JSON.stringify(list)
  const reloaded = todo.loadPersistedTodos(serialized)
  assert.strictEqual(reloaded.length, 0, 'Empty list must stay empty after closing and reopening')

  const prog = todo.getTodoProgress(reloaded)
  assert.strictEqual(prog.completedCount, 0)
  assert.strictEqual(prog.totalCount, 0)
  assert.strictEqual(prog.progressRatio, 0)
})

runTest('Todo Removal Test 5: TodayWidget and CSS implement hover delete, keyboard access, empty state, and preserve layout', () => {
  const widgetSrc = fs.readFileSync(
    path.resolve(__dirname, '../src/renderer/src/components/widgets/TodayWidget.tsx'),
    'utf8'
  )
  const cssSrc = fs.readFileSync(
    path.resolve(__dirname, '../src/renderer/src/styles/index.css'),
    'utf8'
  )

  assert(!widgetSrc.includes('todos.slice(0, 3)'), 'Must display all tasks inside scrollable container')
  assert(widgetSrc.includes('Trash2') && widgetSrc.includes('RotateCcw'), 'Must render Trash2 delete icon and RotateCcw undo icon')
  assert(widgetSrc.includes('aria-label={`Delete task ${item.text}`}'), 'Delete control must have accessible label')
  assert(widgetSrc.includes("e.key === 'Delete'") && widgetSrc.includes("e.key.toLowerCase() === 'z'"), 'Must support keyboard Delete and Ctrl+Z Undo')
  assert(widgetSrc.includes('No tasks remaining') && widgetSrc.includes('+ Add new task'), 'Must show clean empty state with add option')
  assert(widgetSrc.includes("height: '166px'"), 'Must preserve Today card 166px height')
  assert(cssSrc.includes('.today-todo-delete-btn') && cssSrc.includes('width: 22px'), 'Fixed-width delete button slot prevents task text alignment jump')
  assert(cssSrc.includes('.today-todo-row:hover .today-todo-delete-btn'), 'Delete icon must appear on row hover/focus')
})

console.log(`\n=== ALL ${passed} TODAY TO-DO REMOVAL VERIFICATION TESTS PASSED ===`)
