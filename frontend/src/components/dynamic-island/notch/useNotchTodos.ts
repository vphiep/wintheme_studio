import { useEffect, useState } from 'react';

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
  try {
    const raw = window.localStorage.getItem(TODO_STORAGE_KEY);
    if (raw === null) return DEFAULT_TODOS;
    const parsed = JSON.parse(raw) as NotchTodoItem[];
    return Array.isArray(parsed) ? parsed : DEFAULT_TODOS;
  } catch {
    return DEFAULT_TODOS;
  }
}

export function useNotchTodos() {
  const [todos, setTodos] = useState<NotchTodoItem[]>(loadTodos);

  useEffect(() => {
    try {
      window.localStorage.setItem(TODO_STORAGE_KEY, JSON.stringify(todos));
    } catch {
      // Ignore quota errors
    }
  }, [todos]);

  const toggleTodo = (id: string) => {
    setTodos((prev) =>
      prev.map((item) => (item.id === id ? { ...item, completed: !item.completed } : item))
    );
  };

  const addTodo = (title: string, timeRange = 'Today') => {
    const clean = title.trim();
    if (!clean) return;
    setTodos((prev) => [
      ...prev,
      {
        id: `todo-${Date.now()}`,
        title: clean,
        timeRange: timeRange.trim() || 'Anytime',
        completed: false,
        ringTone: 'amber',
      },
    ]);
  };

  const deleteTodo = (id: string) => {
    setTodos((prev) => prev.filter((item) => item.id !== id));
  };

  const clearAllTodos = () => {
    setTodos([]);
  };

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
