// 「その場で診断」用の、専門用語を使わないくだけた文章。すべて自作。
// 相手（お客様）に画面を見せる前提なので、否定的な内容は前向きな言い方にそろえる。
import type { CompatFactor, CompatResult } from '../engine'

/** その場で診断から保存したカードに付けるタグ */
export const QUICK_TAG = 'その場診断'

interface Casual {
  text: string
  tone: 'good' | 'caution'
  /** 並べ替え用（仕事＋プライベートの点） */
  weight: number
}

/** 相性の因子1つを、雑談向けのひと言にする。labels は表示名（例：「よしきさん」「あなた」） */
export function casualFactor(f: CompatFactor, labels: [string, string]): Casual | null {
  const from = f.params.from !== undefined ? labels[f.params.from] : ''
  const to = f.params.to !== undefined ? labels[f.params.to] : ''
  const weight = f.work + f.private
  const good = (text: string): Casual => ({ text, tone: 'good', weight })
  const caution = (text: string): Casual => ({ text, tone: 'caution', weight })

  switch (f.key) {
    case 'stem.kango':
      return good('タイプは違っても、自然と引き合って歩み寄れる2人')
    case 'stem.same':
      return good('物事の考え方が似ていて、説明しなくても通じやすい')
    case 'stem.gen':
      return good(`${from}が${to}の良さを引き出せる関係`)
    case 'stem.ctrl':
      return caution(`${from}のペースが強く出やすいので、${to}の意見を聞く時間をとると◎`)
    case 'branch.same':
      return good('生活のリズムや感覚が近い')
    case 'branch.rikugo':
      return good('一緒にいると安心感がある')
    case 'branch.sango':
      return good('同じ目標に向かうと、勢いがつきやすい')
    case 'branch.chu':
      return caution('考え方が正反対になりやすい。違いを面白がれると最強のコンビに')
    case 'branch.kei':
      return caution('小さな行き違いに気をつけると、ぐっと付き合いやすくなる')
    case 'branch.gai':
      return caution('ペースの違いを先に伝え合っておくと安心')
    case 'element.complement':
      return good(`${to}の苦手なところを、${from}が自然と補える`)
    case 'kyusei.same':
      return good('価値観の土台が近く、気心が知れやすい')
    case 'kyusei.gen':
      return good(`${from}が${to}を伸ばしてあげられる関係`)
    case 'kyusei.ctrl':
      return caution(`${from}が引っぱりがち。お互いの案を最後まで聞くと、ぐっと噛み合う`)
    default:
      return null
  }
}

/** 相性結果から、いいところ（最大3つ）と気をつけたいところ（最大1つ）を選ぶ */
export function casualCompat(r: CompatResult, labels: [string, string]): { good: string[]; caution: string[] } {
  const lines = r.factors.map((f) => casualFactor(f, labels)).filter((l): l is Casual => l !== null)
  const pick = (tone: 'good' | 'caution', count: number) =>
    [
      ...new Set(
        lines
          .filter((l) => l.tone === tone)
          .sort((a, b) => (tone === 'good' ? b.weight - a.weight : a.weight - b.weight))
          .map((l) => l.text),
      ),
    ].slice(0, count)
  return { good: pick('good', 3), caution: pick('caution', 1) }
}

/** 総合点のひと言。低い点でも前向きな言い方にする */
export function casualScoreLabel(score: number): string {
  if (score >= 80) return 'かなり噛み合う2人！'
  if (score >= 65) return 'いいコンビになれそう'
  if (score >= 50) return 'お互いの違いを活かせる組み合わせ'
  return '刺激し合って成長できる組み合わせ'
}

/** 「当たってますか？」の選択肢（フィードバックの当たり／外れ／不明に対応） */
export const QUICK_VERDICTS = [
  { value: 'hit', label: '当たってる！' },
  { value: 'miss', label: 'ちょっと違うかも' },
  { value: 'unknown', label: 'わからない' },
] as const
