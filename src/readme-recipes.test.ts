import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const RECIPES = [...read('README.md').matchAll(/<!-- recipe: (\S+) -->\n```ts\n([\s\S]*?)```\n/g)]

describe('README recipes', () => {
  it('shows a recipe for every supported framework', () => {
    expect(RECIPES.map(([, path]) => path)).toEqual([
      'inngest/refund.ts',
      'temporal/activities.ts',
      'temporal/workflow.ts',
      'temporal/callback.ts',
      'vercel-workflow/refund.ts',
      'trigger/refund.ts',
    ])
  })

  it.each(RECIPES.map(([, path, code]) => [path, code]))('%s is the code its tests run', (path, code) => {
    expect(code).toBe(read(`recipes/${path}`))
  })
})
