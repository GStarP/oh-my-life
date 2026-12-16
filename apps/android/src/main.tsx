import { ChakraProvider } from '@chakra-ui/react'
import { QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { loadImages } from './images'
import { loadCloud, loadTheme, queries, report } from './state'
import { system } from './theme'

void Promise.all([loadTheme(), loadImages(), loadCloud()]).catch(report).finally(() => {
  createRoot(document.getElementById('root')!).render(
    <ChakraProvider value={system}>
      <QueryClientProvider client={queries}><App /></QueryClientProvider>
    </ChakraProvider>
  )
})
