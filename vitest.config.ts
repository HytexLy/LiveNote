import { configDefaults, defineConfig } from 'vitest/config'

// training/ holds the model training scripts and a copy of llama.cpp, which has its own tests.
export default defineConfig({ test: { exclude: [...configDefaults.exclude, 'training/**'] } })
