import { describe, expect, it, vi } from 'vitest'
import { asksForEquation, asksForGraph, trimEquationReply, trimGraphReply } from '../src/main/tasks'

vi.mock('electron', () => ({ app: {} }))

const ask = (message: string) => ({ message, selection: '', history: [] })

describe('short graph and equation replies', () => {
  it('finds typed equation requests, but not questions or other tasks', () => {
    expect(asksForEquation(ask('make an equation for kinetic energy'))).toBe(true)
    expect(asksForEquation(ask('Can you write the formula for density?'))).toBe(true)
    expect(asksForEquation(ask('balance the equation for burning methane'))).toBe(true)
    expect(asksForEquation(ask('what does this equation mean?'))).toBe(false)
    expect(asksForEquation(ask('make notes on the ideal gas equation'))).toBe(false)
    expect(asksForGraph(ask('make a graph of y = x^2'))).toBe(true)
  })

  it('keeps a graph and at most two sentences', () => {
    const graph = '```graph\n{"title":"T"}\n```'
    const reply = `Here is your graph!\n\n${graph}\n\nIt shows a rise. The peak is at $x = 2.5$. It then falls.\n\n## More\n\n- detail`
    expect(trimGraphReply(reply)).toBe(`${graph}\n\nIt shows a rise. The peak is at $x = 2.5$.`)
    expect(trimGraphReply('This can’t be drawn, as a circuit has no axes.')).toBe('This can’t be drawn, as a circuit has no axes.')
  })

  it('keeps display maths and one sentence', () => {
    const reply = 'The ideal gas law:\n\n$$\nPV = nRT\n$$\n\nwhere:\n- $P$ is pressure\n\nIt relates the pressure, volume and temperature of a gas. It assumes ideal behaviour.'
    expect(trimEquationReply(reply)).toBe('$$\nPV = nRT\n$$\n\nIt relates the pressure, volume and temperature of a gas.')
    expect(trimEquationReply('$$E_k = \\tfrac{1}{2}mv^2$$\n\nThis is kinetic energy. More text.')).toBe('$$E_k = \\tfrac{1}{2}mv^2$$\n\nThis is kinetic energy.')
  })
})
