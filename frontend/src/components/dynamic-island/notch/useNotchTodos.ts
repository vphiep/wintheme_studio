import { useEffect, useState } from 'react';
import { create } from 'zustand';

export interface NotchTodoItem {
  id: string;
  title: string;
  timeRange: string;
  completed: boolean;
  ringTone: 'emerald' | 'amber' | 'slate';
}

const TODO_STORAGE_KEY = 'wintheme.notch.todos.v1';
const CITY_STORAGE_KEY = 'wintheme.notch.weatherCity.v1';

const DEFAULT_TODOS: NotchTodoItem[] = [];

function loadTodos(): NotchTodoItem[] {
  if (typeof window === 'undefined') return DEFAULT_TODOS;
  try {
    const raw = window.localStorage.getItem(TODO_STORAGE_KEY);
    if (raw === null) return DEFAULT_TODOS;
    const parsed = JSON.parse(raw) as NotchTodoItem[];
    return Array.isArray(parsed) ? parsed : DEFAULT_TODOS;
  } catch {
    return DEFAULT_TODOS;
  }
}

function saveTodos(todos: NotchTodoItem[]) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(TODO_STORAGE_KEY, JSON.stringify(todos));
  } catch {
    // Ignore quota errors
  }
}

interface NotchTodoStoreState {
  todos: NotchTodoItem[];
  toggleTodo: (id: string) => void;
  addTodo: (title: string, timeRange?: string) => void;
  deleteTodo: (id: string) => void;
  clearAllTodos: () => void;
}

export const useNotchTodoStore = create<NotchTodoStoreState>((set, get) => ({
  todos: loadTodos(),
  toggleTodo: (id) => {
    const next = get().todos.map((item) =>
      item.id === id ? { ...item, completed: !item.completed } : item
    );
    saveTodos(next);
    set({ todos: next });
  },
  addTodo: (title, timeRange = 'Today') => {
    const clean = title.trim();
    if (!clean) return;
    const next: NotchTodoItem[] = [
      ...get().todos,
      {
        id: `todo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: clean,
        timeRange: timeRange.trim() || 'Anytime',
        completed: false,
        ringTone: 'amber',
      },
    ];
    saveTodos(next);
    set({ todos: next });
  },
  deleteTodo: (id) => {
    const next = get().todos.filter((item) => item.id !== id);
    saveTodos(next);
    set({ todos: next });
  },
  clearAllTodos: () => {
    saveTodos([]);
    set({ todos: [] });
  },
}));

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === TODO_STORAGE_KEY) {
      useNotchTodoStore.setState({ todos: loadTodos() });
    }
  });
}

export function useNotchTodos() {
  const todos = useNotchTodoStore((s) => s.todos);
  const toggleTodo = useNotchTodoStore((s) => s.toggleTodo);
  const addTodo = useNotchTodoStore((s) => s.addTodo);
  const deleteTodo = useNotchTodoStore((s) => s.deleteTodo);
  const clearAllTodos = useNotchTodoStore((s) => s.clearAllTodos);

  const completedCount = todos.filter((t) => t.completed).length;
  const remainingCount = todos.length - completedCount;
  const nextPending = todos.find((t) => !t.completed) ?? null;

  return {
    todos,
    completedCount,
    remainingCount,
    nextPending,
    toggleTodo,
    addTodo,
    deleteTodo,
    clearAllTodos,
  };
}

export function useNotchWeatherCity(defaultCity = 'Ho Chi Minh') {
  const [city, setCity] = useState<string>(() => {
    try {
      return window.localStorage.getItem(CITY_STORAGE_KEY) || defaultCity;
    } catch {
      return defaultCity;
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(CITY_STORAGE_KEY, city);
    } catch {
      // Ignore quota errors
    }
  }, [city]);

  return { city, setCity };
}
