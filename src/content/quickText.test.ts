import { describe, expect, it } from 'vitest'
import { computeChart, computeCompat } from '../engine'
import { casualCompat, casualFactor, casualScoreLabel } from './quickText'

const JARGON = /日干|日支|月支|年支|干合|支合|三合|冲|刑|害|相生|相剋|本命星|五行|通変星|十二運/

describe('その場で診断の文章', () => {
  const pairs = [
    ['1985-04-12', '1990-11-03'],
    ['1978-09-29', '2001-03-04'],
    ['2021-02-03', '1988-12-01'],
    ['1990-05-15', '1990-05-15'],
  ]
  it('専門用語を使わず、いいところは最大3つ・気をつけたいところは最大1つ', () => {
    for (const [a, b] of pairs) {
      const r = computeCompat(computeChart(a), computeChart(b))
      const c = casualCompat(r, ['よしきさん', 'あなた'])
      expect(c.good.length).toBeLessThanOrEqual(3)
      expect(c.caution.length).toBeLessThanOrEqual(1)
      for (const line of [...c.good, ...c.caution]) {
        expect(line).not.toMatch(JARGON)
        expect(line).not.toContain('undefined')
      }
    }
  })
  it('全ての因子に、くだけた言い方がある', () => {
    const keys = ['stem.kango', 'stem.same', 'stem.gen', 'stem.ctrl', 'branch.same', 'branch.rikugo', 'branch.sango', 'branch.chu', 'branch.kei', 'branch.gai', 'element.complement', 'kyusei.same', 'kyusei.gen', 'kyusei.ctrl']
    for (const key of keys) {
      const line = casualFactor({ key, system: 'shichu', work: 1, private: 1, params: { from: 0, to: 1 } }, ['Aさん', 'Bさん'])
      expect(line?.text, key).toBeTruthy()
    }
  })
  it('点数のひと言はどの点でも前向き', () => {
    for (const s of [20, 49, 50, 65, 80, 98]) expect(casualScoreLabel(s)).not.toMatch(/悪|合わない|最悪/)
  })
})
