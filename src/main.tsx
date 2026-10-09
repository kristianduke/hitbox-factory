import React from 'react'
import ReactDOM from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import App from './App'
import { ErrorBoundary } from './app/ErrorBoundary'
import { ToastProvider } from './components/ui/Toast'
import { limitNativeContextMenu } from './lib/nativeMenu'
import { ThemeProvider } from './theme/ThemeProvider'
import './index.css'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Data is local and changes only through this app (and, later, its own
      // agents, which push events). Refetching on focus would just be churn.
      refetchOnWindowFocus: false,
      retry: false,
      staleTime: 30_000,
    },
  },
})

limitNativeContextMenu()

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <ThemeProvider>
      <ErrorBoundary>
        <QueryClientProvider client={queryClient}>
          <ToastProvider>
            <App />
          </ToastProvider>
        </QueryClientProvider>
      </ErrorBoundary>
    </ThemeProvider>
  </React.StrictMode>,
)
