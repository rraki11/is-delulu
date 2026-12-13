import React, { useState, useEffect, useRef, useCallback } from 'react'
import { motion, AnimatePresence } from 'motion/react'
import { Sun, Check, Plus, CornerDownLeft, Trash2, RotateCcw } from 'lucide-react'
import { HITODAMA_EASING } from '../../shared'
import { useIslandStore } from '../../store/useIslandStore'
import {
  TodoItem,
  DeletedTodoEntry,
  TODOS_STORAGE_KEY,
  loadPersistedTodos,
  addTodoItem,
  toggleTodoItem,
  removeTodoItem,
  restoreTodoItem,
  getTodoProgress
} from '../../../../shared/todoList'

const UNDO_TIMEOUT_MS = 5000

export const TodayWidget: React.FC = () => {
  const clockFormat = useIslandStore((s) => s.preferences?.clockFormat)
  const [timeState, setTimeState] = useState({
    hour: '09',
    minute: '41',
    period: 'AM',
    dayStr: 'Tue 29'
  })

  // To-do list state persisted to localStorage
  const [todos, setTodos] = useState<TodoItem[]>(() => {
    try {
      return loadPersistedTodos(localStorage.getItem(TODOS_STORAGE_KEY))
    } catch {
      return loadPersistedTodos(null)
    }
  })
  const todosRef = useRef(todos)
  todosRef.current = todos
  const didMountPersistRef = useRef(false)

  const [newTodoText, setNewTodoText] = useState('')
  const [isAdding, setIsAdding] = useState(false)
  const [deletedEntry, setDeletedEntry] = useState<DeletedTodoEntry | null>(null)
  const undoTimerRef = useRef<NodeJS.Timeout | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const clearUndoTimer = useCallback(() => {
    if (undoTimerRef.current) {
      clearTimeout(undoTimerRef.current)
      undoTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    return () => clearUndoTimer()
  }, [clearUndoTimer])

  // Persist every committed change synchronously-after-commit without React updater side-effects
  useEffect(() => {
    if (!didMountPersistRef.current) {
      didMountPersistRef.current = true
      return
    }
    try {
      localStorage.setItem(TODOS_STORAGE_KEY, JSON.stringify(todos))
    } catch {}
  }, [todos])

  // Real-time clock update
  useEffect(() => {
    const updateTime = (): void => {
      const now = new Date()
      const is12h = clockFormat !== '24h'
      let h = now.getHours()
      const period = h >= 12 ? 'PM' : 'AM'
      if (is12h) {
        h = h % 12
        if (h === 0) h = 12
      }
      const hourStr = String(h).padStart(2, '0')
      const minuteStr = String(now.getMinutes()).padStart(2, '0')
      const periodStr = is12h ? period : ''
      const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
      const dayStr = `${days[now.getDay()]} ${now.getDate()}`

      setTimeState((prev) =>
        prev.hour === hourStr &&
        prev.minute === minuteStr &&
        prev.period === periodStr &&
        prev.dayStr === dayStr
          ? prev
          : { hour: hourStr, minute: minuteStr, period: periodStr, dayStr }
      )
    }

    updateTime()
    const timer = setInterval(updateTime, 1000)
    return () => clearInterval(timer)
  }, [clockFormat])

  const toggleTodo = useCallback((id: string): void => {
    setTodos((prev) => toggleTodoItem(prev, id))
  }, [])

  const handleAddTodo = useCallback((): void => {
    if (!newTodoText.trim()) return
    setTodos((prev) => addTodoItem(prev, newTodoText))
    setNewTodoText('')
    setIsAdding(false)
  }, [newTodoText])

  const handleDeleteTodo = useCallback(
    (id: string): void => {
      const { removed } = removeTodoItem(todosRef.current, id)
      setTodos((prev) => removeTodoItem(prev, id).next)
      if (!removed) return
      clearUndoTimer()
      setDeletedEntry(removed)
      undoTimerRef.current = setTimeout(() => {
        undoTimerRef.current = null
        setDeletedEntry(null)
      }, UNDO_TIMEOUT_MS)
    },
    [clearUndoTimer]
  )

  const handleUndoDelete = useCallback((): void => {
    const entry = deletedEntry
    if (!entry) return
    clearUndoTimer()
    setDeletedEntry(null)
    setTodos((prev) => restoreTodoItem(prev, entry))
  }, [deletedEntry, clearUndoTimer])

  const { completedCount, totalCount, progressRatio } = getTodoProgress(todos)
  const ringCircumference = 2 * Math.PI * 13

  // Week days generation around current date
  const weekDays = ['M', 'T', 'W', 'T', 'F', 'S', 'S']
  const todayDate = new Date().getDate()
  const weekDates = [28, 29, 30, 1, 2, 3, 4]

  return (
    <div
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        justifyContent: 'center',
        alignItems: 'flex-start',
        gap: '14px',
        width: '100%',
        maxWidth: '560px',
        margin: '0 auto',
        padding: '2px 0',
        boxSizing: 'border-box',
        userSelect: 'none'
      }}
    >
      {/* Left Rail: Clock & Weather Cards */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', width: '176px', flexShrink: 0 }}>
        {/* Large Digital Clock Card (176px × 200px) */}
        <div
          style={{
            width: '176px',
            height: '200px',
            borderRadius: '16px',
            clipPath: 'inset(0 round 16px)',
            isolation: 'isolate',
            background: 'var(--surface-glass)',
            border: '1px solid var(--surface-glass-border)',
            boxShadow: 'var(--surface-glass-shadow)',
            position: 'relative',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '12px 0',
            boxSizing: 'border-box'
          }}
        >
          {/* Hour */}
          <span
            className="tabular-nums font-mono"
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: '54px',
              fontWeight: 700,
              color: 'var(--text-primary)',
              lineHeight: 1,
              letterSpacing: '-0.04em'
            }}
          >
            {timeState.hour}
          </span>

          {/* Animated Blinking Dots */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', margin: '8px 0' }}>
            {[-1, 0, 1].map((dot) => (
              <motion.span
                key={dot}
                style={{
                  width: '6px',
                  height: '6px',
                  borderRadius: '50%',
                  backgroundColor: dot === 0 ? 'var(--hitodama-accent, #D7B56D)' : 'var(--text-secondary)'
                }}
                animate={dot === 0 ? { opacity: [1, 0.3, 1] } : undefined}
                transition={dot === 0 ? { duration: 1.5, repeat: Infinity, ease: 'linear' } : undefined}
              />
            ))}
          </div>

          {/* Minute */}
          <span
            className="tabular-nums font-mono"
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: '54px',
              fontWeight: 700,
              color: 'var(--text-primary)',
              lineHeight: 1,
              letterSpacing: '-0.04em'
            }}
          >
            {timeState.minute}
          </span>

          {/* Footer Badge */}
          <span
            style={{
              marginTop: '10px',
              fontSize: '11px',
              fontWeight: 600,
              color: 'var(--text-secondary)',
              letterSpacing: '0.02em'
            }}
          >
            {timeState.period ? `${timeState.period} · ` : ''}{timeState.dayStr}
          </span>
        </div>

        {/* Weather Card (176px × 138px) */}
        <div
          style={{
            width: '176px',
            height: '138px',
            borderRadius: '16px',
            clipPath: 'inset(0 round 16px)',
            isolation: 'isolate',
            background: 'var(--surface-glass)',
            border: '1px solid var(--surface-glass-border)',
            boxShadow: 'var(--surface-glass-shadow)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '12px',
            gap: '6px',
            boxSizing: 'border-box'
          }}
        >
          <Sun size={32} color="#F2C94C" strokeWidth={2} />
          <span className="tabular-nums font-mono" style={{ fontFamily: 'var(--font-mono)', fontSize: '24px', fontWeight: 700, color: 'var(--text-primary)' }}>
            32°C
          </span>
          <span style={{ fontFamily: 'var(--font-ui)', fontSize: '11px', color: 'var(--text-secondary)', fontWeight: 500 }}>
            Mostly clear
          </span>
        </div>
      </div>

      {/* Right Rail: Calendar & To-Do Cards */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', width: '354px', maxWidth: '100%' }}>
        {/* Weekly Calendar Card (354px × 172px) */}
        <div
          style={{
            width: '100%',
            height: '172px',
            borderRadius: '16px',
            clipPath: 'inset(0 round 16px)',
            isolation: 'isolate',
            background: 'var(--surface-glass)',
            border: '1px solid var(--surface-glass-border)',
            boxShadow: 'var(--surface-glass-shadow)',
            padding: '12px 16px',
            boxSizing: 'border-box',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between'
          }}
        >
          {/* Calendar Header */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontFamily: 'var(--font-ui)', fontSize: '13px', fontWeight: 600, color: 'var(--text-primary)' }}>
              This week
            </span>
            <span style={{ fontFamily: 'var(--font-ui)', fontSize: '11px', color: 'var(--text-secondary)', fontWeight: 500 }}>
              Sep 28 – Oct 4
            </span>
          </div>

          {/* 7-Day Columns */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '6px' }}>
            {weekDays.map((day, idx) => {
              const dNum = weekDates[idx]
              const isToday = dNum === todayDate || idx === 1

              return (
                <div
                  key={idx}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: '4px'
                  }}
                >
                  <span style={{ fontFamily: 'var(--font-ui)', fontSize: '11px', color: 'var(--text-muted)', fontWeight: 500 }}>
                    {day}
                  </span>
                  <div
                    className="tabular-nums font-mono"
                    style={{
                      fontFamily: 'var(--font-mono)',
                      width: '28px',
                      height: '28px',
                      borderRadius: '50%',
                      background: isToday ? 'var(--surface-active-glass)' : 'transparent',
                      border: isToday ? '1px solid var(--surface-active-border)' : '1px solid transparent',
                      color: isToday ? 'var(--text-accent, var(--hitodama-accent, #D7B56D))' : 'var(--text-primary)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '12px',
                      fontWeight: isToday ? 700 : 500
                    }}
                  >
                    {dNum}
                  </div>
                </div>
              )
            })}
          </div>

          {/* Next Agenda Callout */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
              padding: '6px 10px',
              borderRadius: '10px',
              backgroundColor: 'var(--surface-glass-subtle)',
              border: '1px solid var(--surface-glass-border)'
            }}
          >
            <div
              style={{
                width: '3px',
                height: '24px',
                borderRadius: '2px',
                backgroundColor: 'var(--hitodama-accent, #D7B56D)'
              }}
            />
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-accent, var(--hitodama-accent, #D7B56D))' }}>
                Next · 11:00 AM
              </span>
              <span style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                Daily AI news research
              </span>
            </div>
          </div>
        </div>

        {/* To-Do / Timer Card (354px × 166px) */}
        <div
          onKeyDown={(e) => {
            if (
              (e.ctrlKey || e.metaKey) &&
              e.key.toLowerCase() === 'z' &&
              deletedEntry &&
              document.activeElement?.tagName !== 'INPUT'
            ) {
              e.preventDefault()
              handleUndoDelete()
            }
          }}
          style={{
            width: '100%',
            height: '166px',
            borderRadius: '16px',
            clipPath: 'inset(0 round 16px)',
            isolation: 'isolate',
            background: 'var(--surface-glass)',
            border: '1px solid var(--surface-glass-border)',
            boxShadow: 'var(--surface-glass-shadow)',
            padding: '12px 16px',
            boxSizing: 'border-box',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between'
          }}
        >
          {/* Header with Brief Undo Pill & Circular Counter Ring */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
              <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-primary)', whiteSpace: 'nowrap' }}>
                To-Do List
              </span>
              <AnimatePresence>
                {deletedEntry && (
                  <motion.button
                    key="todo-undo-btn"
                    type="button"
                    aria-label={`Undo delete ${deletedEntry.item.text}`}
                    title="Undo task deletion (Ctrl+Z)"
                    onClick={handleUndoDelete}
                    initial={{ opacity: 0, scale: 0.92, x: -4 }}
                    animate={{ opacity: 1, scale: 1, x: 0 }}
                    exit={{ opacity: 0, scale: 0.92, x: -4 }}
                    transition={{ duration: 0.16, ease: HITODAMA_EASING }}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      height: '20px',
                      padding: '0 8px',
                      borderRadius: '9999px',
                      border: '1px solid var(--surface-active-border)',
                      background: 'var(--surface-active-glass)',
                      color: 'var(--text-accent, var(--hitodama-accent, #4ADE80))',
                      fontSize: '11px',
                      fontWeight: 600,
                      cursor: 'pointer',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    <RotateCcw size={10} strokeWidth={2.4} />
                    <span>Undo</span>
                  </motion.button>
                )}
              </AnimatePresence>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
              <svg width="24" height="24" viewBox="0 0 30 30" aria-hidden="true">
                <circle
                  cx="15"
                  cy="15"
                  r="13"
                  fill="none"
                  stroke="rgba(255, 255, 255, 0.12)"
                  strokeWidth="3.5"
                />
                <circle
                  cx="15"
                  cy="15"
                  r="13"
                  fill="none"
                  stroke="var(--hitodama-accent, #D7B56D)"
                  strokeWidth="3.5"
                  strokeLinecap="round"
                  strokeDasharray={`${ringCircumference * progressRatio} ${ringCircumference}`}
                  transform="rotate(-90 15 15)"
                  style={{ transition: 'stroke-dasharray 200ms ease' }}
                />
              </svg>
              <span
                className="tabular-nums font-mono"
                style={{ fontFamily: 'var(--font-mono)', fontSize: '12px', fontWeight: 600, color: '#8E919A' }}
              >
                {completedCount} / {totalCount}
              </span>
            </div>
          </div>

          {/* Interactive To-Do Items List or Empty State */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '2px',
              height: '78px',
              overflowY: 'auto',
              paddingRight: '2px'
            }}
          >
            {todos.length === 0 ? (
              <div
                style={{
                  height: '100%',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '4px'
                }}
              >
                <span style={{ fontSize: '11px', color: '#8E919A' }}>
                  No tasks remaining
                </span>
                {!isAdding && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsAdding(true)
                      requestAnimationFrame(() => inputRef.current?.focus())
                    }}
                    style={{
                      background: 'none',
                      border: 'none',
                      padding: '2px 6px',
                      borderRadius: '6px',
                      color: 'var(--hitodama-accent, #4ADE80)',
                      fontSize: '11px',
                      fontWeight: 600,
                      cursor: 'pointer'
                    }}
                  >
                    + Add new task
                  </button>
                )}
              </div>
            ) : (
              <AnimatePresence initial={false}>
                {todos.map((item) => (
                  <motion.div
                    key={item.id}
                    layout="position"
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, x: 10, height: 0 }}
                    transition={{ duration: 0.16, ease: HITODAMA_EASING }}
                    style={{ overflow: 'hidden', flexShrink: 0 }}
                  >
                    <div className="today-todo-row">
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={item.completed}
                        aria-label={item.text}
                        className="today-todo-toggle-btn"
                        onClick={() => toggleTodo(item.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Delete' || e.key === 'Backspace') {
                            e.preventDefault()
                            handleDeleteTodo(item.id)
                          }
                        }}
                        style={{
                          flex: 1,
                          minWidth: 0,
                          display: 'flex',
                          alignItems: 'center',
                          gap: '10px',
                          background: 'none',
                          border: 'none',
                          padding: 0,
                          textAlign: 'left',
                          cursor: 'pointer',
                          opacity: item.completed ? 0.45 : 1,
                          transition: 'opacity 160ms ease'
                        }}
                      >
                        <div
                          style={{
                            width: '16px',
                            height: '16px',
                            borderRadius: '5px',
                            flexShrink: 0,
                            border: item.completed
                              ? '1px solid var(--surface-active-border)'
                              : '1.5px solid var(--surface-glass-border-hover)',
                            background: item.completed ? 'var(--surface-active-glass)' : 'transparent',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            color: 'var(--text-accent, var(--hitodama-accent, #D7B56D))'
                          }}
                        >
                          {item.completed && <Check size={11} strokeWidth={3} />}
                        </div>
                        <span
                          style={{
                            fontSize: '12px',
                            color: 'var(--text-primary)',
                            textDecoration: item.completed ? 'line-through' : 'none',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap'
                          }}
                        >
                          {item.text}
                        </span>
                      </button>

                      <button
                        type="button"
                        className="today-todo-delete-btn"
                        aria-label={`Delete task ${item.text}`}
                        title="Delete task"
                        onClick={(e) => {
                          e.stopPropagation()
                          handleDeleteTodo(item.id)
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </motion.div>
                ))}
              </AnimatePresence>
            )}
          </div>

          {/* Add a to-do row */}
          {isAdding ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <input
                ref={inputRef}
                type="text"
                value={newTodoText}
                onChange={(e) => setNewTodoText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleAddTodo()
                  if (e.key === 'Escape') setIsAdding(false)
                }}
                placeholder="New task..."
                style={{
                  flex: 1,
                  height: '26px',
                  borderRadius: '7px',
                  backgroundColor: 'var(--bg-input)',
                  border: '1px solid var(--surface-glass-border)',
                  outline: 'none',
                  color: 'var(--text-primary)',
                  padding: '0 8px',
                  fontSize: '11px'
                }}
                autoFocus
              />
              <button
                type="button"
                aria-label="Save new task"
                onClick={handleAddTodo}
                style={{
                  background: 'var(--surface-active-glass)',
                  border: '1px solid var(--surface-active-border)',
                  borderRadius: '7px',
                  color: 'var(--text-accent, var(--hitodama-accent, #D7B56D))',
                  padding: '4px 8px',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center'
                }}
              >
                <CornerDownLeft size={12} strokeWidth={2.5} />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setIsAdding(true)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                background: 'none',
                border: 'none',
                color: '#8E919A',
                fontSize: '11px',
                fontWeight: 500,
                cursor: 'pointer',
                padding: '2px 0'
              }}
            >
              <Plus size={14} />
              <span>Add a to-do…</span>
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

export default TodayWidget
