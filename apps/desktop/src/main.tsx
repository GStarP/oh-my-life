import { ChakraProvider } from '@chakra-ui/react'
import { QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { system } from 'ui'
import { App } from './App'
import { loadCloud, loadTheme, queries, report } from './state'

void Promise.all([loadTheme(), loadCloud()]).catch(report).finally(() => {
  createRoot(document.getElementById('root')!).render(
    <ChakraProvider value={system}>
      <QueryClientProvider client={queries}><App /></QueryClientProvider>
    </ChakraProvider>
  )
})
