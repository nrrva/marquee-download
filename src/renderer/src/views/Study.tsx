import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, Check, ClipboardPaste, GraduationCap, Pencil, Plus, RotateCcw, Trash2, Volume2, X } from 'lucide-react'
import type { Card, Deck } from '@shared/types'
import { isRight, readCards, schedule, waitText, type Grade } from '@shared/study'
import { api } from '../api'
import { AloudBar } from '../components/AloudBar'
import { Button, Empty, FormModal, IconButton, Modal, Page, Progress, TextInput } from '../components/ui'
import { count } from '../format'
import { fail, notify } from '../state/data'
import { readAloud } from '../state/aloud'

type Mode = 'review' | 'cram' | 'test' | 'match'
type Screen = { at: 'list' } | { at: 'edit'; deck: Deck | null } | { at: Mode; deck: Deck }

const shuffle = <T,>(list: T[]): T[] => list.map((x) => [Math.random(), x] as const).sort((a, b) => a[0] - b[0]).map(([, x]) => x)

export function StudyView() {
  const [decks, setDecks] = useState<Deck[] | null>(null)
  const [screen, setScreen] = useState<Screen>({ at: 'list' })
  const [deleting, setDeleting] = useState<Deck | null>(null)
  const refresh = () => api.getDecks().then(setDecks, fail)
  useEffect(() => { if (screen.at === 'list') void refresh() }, [screen])
  const home = () => setScreen({ at: 'list' })
  if (screen.at === 'edit') return <Editor deck={screen.deck} onDone={home} />
  if (screen.at !== 'list') return <Session key={screen.at} deck={screen.deck} mode={screen.at} onDone={home} />
  if (!decks) return null
  return (
    <Page title="Flashcards" actions={<Button tone="bulb" icon={Plus} onClick={() => setScreen({ at: 'edit', deck: null })}>New deck</Button>}>
      {!decks.length ? <Empty icon={GraduationCap} title="No decks yet" actions={<Button tone="bulb" onClick={() => setScreen({ at: 'edit', deck: null })}>Make a deck</Button>}>Type your own cards, or paste a set exported from Quizlet. Marquee brings back the ones you miss.</Empty> : (
        <ul className="max-w-4xl">
          {decks.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-3 border-t border-line py-4 first:border-0">
              <div className="min-w-52 flex-1">
                <div className="truncate text-base font-semibold">{d.name}</div>
                <div className="text-dim">{count(d.count, 'card')}{d.count > 0 && `, ${d.known} known well`}{d.due > 0 && <span className="text-bulb">, {d.due} due now</span>}</div>
              </div>
              <Button tone="bulb" disabled={!d.count} onClick={() => setScreen({ at: d.due + d.fresh > 0 ? 'review' : 'cram', deck: d })}>{d.due + d.fresh > 0 ? 'Study' : 'Study ahead'}</Button>
              <Button disabled={d.count < 2} onClick={() => setScreen({ at: 'test', deck: d })}>Practice test</Button>
              <Button disabled={d.count < 3} onClick={() => setScreen({ at: 'match', deck: d })}>Match game</Button>
              <IconButton icon={Pencil} label={`Edit ${d.name}`} onClick={() => setScreen({ at: 'edit', deck: d })} />
              <IconButton icon={RotateCcw} label={`Start ${d.name} over`} onClick={() => api.resetDeck(d.id).then(() => { notify('Every card is new again'); return refresh() }, fail)} />
              <IconButton icon={Trash2} label={`Delete ${d.name}`} onClick={() => setDeleting(d)} />
            </li>
          ))}
        </ul>
      )}
      {deleting && <FormModal title={`Delete “${deleting.name}”?`} action="Delete deck" danger onClose={() => setDeleting(null)} onSubmit={() => { const { id } = deleting; setDeleting(null); api.deleteDeck(id).then(refresh, fail) }}><p className="text-dim">Its {count(deleting.count, 'card')} and your progress go with it.</p></FormModal>}
    </Page>
  )
}

type Draft = { key: number; id: number | null; front: string; back: string }
let keys = 1
const blank = (): Draft => ({ key: keys++, id: null, front: '', back: '' })

function Editor({ deck, onDone }: { deck: Deck | null; onDone: () => void }) {
  const [name, setName] = useState(deck?.name ?? '')
  const [cards, setCards] = useState<Draft[]>(() => (deck ? [] : [blank(), blank(), blank()]))
  const [pasting, setPasting] = useState(false)
  const [text, setText] = useState('')
  useEffect(() => { if (deck) api.getCards(deck.id).then((list) => setCards([...list.map((c) => ({ key: keys++, ...c })), blank()]), fail) }, [deck])
  const patch = (key: number, change: Partial<Draft>) => setCards((list) => {
    const next = list.map((c) => (c.key === key ? { ...c, ...change } : c))
    return next.at(-1)!.front || next.at(-1)!.back ? [...next, blank()] : next
  })
  const found = useMemo(() => readCards(text), [text])
  const save = () => api.saveDeck(deck?.id ?? null, name, cards.map(({ id, front, back }) => ({ id, front, back }))).then(onDone, fail)
  return (
    <Page title={deck ? 'Edit deck' : 'New deck'} actions={<><Button icon={ClipboardPaste} onClick={() => setPasting(true)}>Paste cards</Button><Button tone="ghost" onClick={onDone}>Cancel</Button><Button tone="bulb" onClick={save}>Save deck</Button></>}>
      <div className="flex max-w-4xl flex-col gap-3">
        <TextInput autoFocus={!deck} aria-label="Deck name" placeholder="Deck name" value={name} onChange={(e) => setName(e.target.value)} className="h-11 w-full text-base" />
        <div className="mt-3 flex gap-3 pr-11 pl-10 text-dim"><span className="flex-1">Front</span><span className="flex-1">Back</span></div>
        {cards.map((c, i) => (
          <div key={c.key} className="flex items-start gap-3 [content-visibility:auto] [contain-intrinsic-size:auto_44px]">
            <span className="w-7 pt-2.5 text-right text-faint tabular-nums">{i + 1}</span>
            {(['front', 'back'] as const).map((side) => <textarea key={side} rows={1} aria-label={`Card ${i + 1} ${side}`} value={c[side]} onChange={(e) => patch(c.key, { [side]: e.target.value })} className="field-sizing-content min-h-10 flex-1 resize-none rounded-md border border-line bg-bg px-3 py-2 leading-relaxed outline-none focus:border-bulb" />)}
            <IconButton icon={X} size={16} label={`Remove card ${i + 1}`} onClick={() => setCards((list) => (list.length > 1 ? list.filter((x) => x.key !== c.key) : [blank()]))} />
          </div>
        ))}
      </div>
      {pasting && (
        <Modal title="Paste cards" onClose={() => setPasting(false)} className="w-[620px]">
          <div className="flex flex-col gap-4 p-6">
            <h2 className="display text-lg">Paste cards</h2>
            <p className="leading-relaxed text-dim">One card per line, with a tab, dash, colon or comma between the front and back. In Quizlet, open a set you made, choose <b className="text-text">Export</b>, and copy the text.</p>
            <textarea autoFocus aria-label="Cards" value={text} onChange={(e) => setText(e.target.value)} className="h-56 resize-none rounded-md border border-line bg-bg p-3 leading-relaxed outline-none focus:border-bulb" placeholder={'hola\thello\ngracias\tthank you'} />
            <div className="flex items-center justify-end gap-2"><span className="mr-auto text-dim">{text.trim() ? `${count(found.length, 'card')} found` : ''}</span><Button tone="ghost" onClick={() => setPasting(false)}>Cancel</Button>
              <Button tone="bulb" disabled={!found.length} onClick={() => { setCards((list) => [...list.filter((c) => c.front || c.back), ...found.map((c) => ({ ...blank(), ...c })), blank()]); setPasting(false); setText('') }}>Add {found.length || ''}</Button></div>
          </div>
        </Modal>
      )}
    </Page>
  )
}

function Session({ deck, mode, onDone }: { deck: Deck; mode: Mode; onDone: () => void }) {
  const [cards, setCards] = useState<Card[] | null>(null)
  useEffect(() => { api.getCards(deck.id).then(setCards, fail) }, [deck])
  return (
    <div className="flex min-h-full flex-col gap-6 px-8 pb-10">
      <header className="flex items-center gap-3"><IconButton icon={ArrowLeft} label="Back to decks" onClick={onDone} /><h1 className="display text-xl">{deck.name}</h1></header>
      {cards && (mode === 'test' ? <Test cards={cards} onDone={onDone} /> : mode === 'match' ? <Match cards={cards} onDone={onDone} /> : <Review cards={cards} cram={mode === 'cram'} onDone={onDone} />)}
    </div>
  )
}

const GRADES: [Grade, string][] = [['again', 'Missed it'], ['hard', 'Hard'], ['good', 'Got it'], ['easy', 'Easy']]
const NEW_PER_SESSION = 20

function Review({ cards, cram, onDone }: { cards: Card[]; cram: boolean; onDone: () => void }) {
  const [queue, setQueue] = useState<Card[]>(() => cram ? shuffle(cards) : [
    ...shuffle(cards.filter((c) => c.dueAt <= Date.now() && (c.reps > 0 || c.lapses > 0))), ...cards.filter((c) => !c.reps && !c.lapses).slice(0, NEW_PER_SESSION)
  ])
  const [total] = useState(queue.length)
  const [flipped, setFlipped] = useState(false)
  const [swap, setSwap] = useState(false)
  const [missed, setMissed] = useState(0)
  const card = queue[0]
  const answer = (grade: Grade) => {
    if (!card) return
    setFlipped(false)
    if (grade === 'again') setMissed((n) => n + 1)
    // Missed cards come around again before the session ends.
    setQueue(([, ...rest]) => (grade === 'again' ? [...rest.slice(0, 4), card, ...rest.slice(4)] : rest))
    if (!cram) api.gradeCard(card.id, grade).then((now) => setQueue((q) => q.map((c) => (c.id === now.id ? now : c))), fail)
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'SELECT') return
      if (e.key === ' ' || (e.key === 'Enter' && !flipped)) { e.preventDefault(); e.stopPropagation(); flipped ? answer('good') : setFlipped(true) }
      else if (flipped && /^[1-4]$/.test(e.key)) answer(GRADES[Number(e.key) - 1][0])
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })
  if (!card) return <Empty icon={Check} title={total ? 'Done for now' : 'Nothing is due'} actions={<Button tone="bulb" onClick={onDone}>Back to decks</Button>}>{total ? `You went through ${count(total, 'card')} and missed ${missed}. ${cram ? '' : 'Marquee brings each one back when you’re about to forget it.'}` : 'Come back later, or choose Study ahead.'}</Empty>
  const [front, back] = swap ? [card.back, card.front] : [card.front, card.back]
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-5">
      <div className="flex items-center gap-4 text-dim"><Progress value={(total - queue.length) / total} className="flex-1" /><span className="tabular-nums">{count(queue.length, 'card')} left</span>
        <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-bulb" checked={swap} onChange={(e) => { setSwap(e.target.checked); setFlipped(false) }} />Show the back first</label></div>
      <button type="button" onClick={() => setFlipped(!flipped)} className="flex min-h-72 flex-1 flex-col items-center justify-center gap-6 rounded-xl bg-card p-10 text-center">
        <span className="text-3xl leading-snug font-semibold whitespace-pre-wrap [overflow-wrap:anywhere]">{front}</span>
        {flipped ? <span className="w-full border-t border-line pt-6 text-2xl leading-snug whitespace-pre-wrap text-bulb [overflow-wrap:anywhere]">{back}</span> : <span className="text-dim">Click or press Space to see the answer</span>}
      </button>
      <div className="flex min-h-16 items-center justify-center gap-2">
        {flipped ? GRADES.map(([grade, label], i) => (
          <button key={grade} type="button" onClick={() => answer(grade)} title={`Press ${i + 1}`} className={`flex w-32 flex-col items-center rounded-md px-3 py-2 ${grade === 'good' ? 'bg-bulb text-black hover:bg-[#ffce70]' : 'bg-raised hover:bg-[#2a2a32]'}`}>
            <span className="font-semibold">{label}</span>{!cram && <span className={`text-xs ${grade === 'good' ? '' : 'text-dim'}`}>{waitText(schedule(card, grade).dueAt - Date.now())}</span>}
          </button>
        )) : <Button icon={Volume2} tone="ghost" onClick={() => void readAloud(front, 0, {}).catch(fail)}>Say it</Button>}
      </div>
      <AloudBar />
    </div>
  )
}

interface Question { card: Card; prompt: string; answer: string; choices: string[] | null }

function Test({ cards, onDone }: { cards: Card[]; onDone: () => void }) {
  const make = (from: Card[]): Question[] => shuffle(from).slice(0, 20).map((card, i) => {
    const others = shuffle([...new Set(cards.map((c) => c.back))].filter((b) => b !== card.back)).slice(0, 3)
    return { card, prompt: card.front, answer: card.back, choices: i % 2 === 0 || card.back.length > 60 ? shuffle([card.back, ...others]) : null }
  })
  const [questions, setQuestions] = useState(() => make(cards))
  const [answers, setAnswers] = useState<Record<number, string>>({})
  const [marked, setMarked] = useState(false)
  const right = (q: Question) => (q.choices ? answers[q.card.id] === q.answer : isRight(answers[q.card.id] ?? '', q.answer))
  const score = questions.filter(right).length
  const again = (list: Card[]) => { setQuestions(make(list)); setAnswers({}); setMarked(false) }
  return (
    <form className="flex max-w-3xl flex-col gap-7" onSubmit={(e) => {
      e.preventDefault()
      if (marked) return
      setMarked(true)
      questions.forEach((q) => void api.gradeCard(q.card.id, right(q) ? 'good' : 'again').catch(fail))
      ;(e.currentTarget.closest('main') as HTMLElement)?.scrollTo({ top: 0 })
    }}>
      {marked && <div className="flex items-center gap-4"><p className="display text-2xl">{score} of {questions.length} right</p><div className="ml-auto flex gap-2">{score < questions.length && questions.length - score >= 2 && <Button onClick={() => again(questions.filter((q) => !right(q)).map((q) => q.card))}>Retry the misses</Button>}<Button onClick={() => again(cards)}>New test</Button><Button tone="bulb" onClick={onDone}>Done</Button></div></div>}
      {questions.map((q, i) => (
        <fieldset key={q.card.id} disabled={marked} className="flex flex-col gap-2.5 border-t border-line pt-5 first-of-type:border-0">
          <legend className="float-left w-full text-base font-semibold whitespace-pre-wrap">{i + 1}. {q.prompt}</legend>
          {q.choices ? <div className="grid grid-cols-2 gap-2">{q.choices.map((c) => <label key={c} className={`flex items-center gap-3 rounded-md px-3 py-2.5 ${answers[q.card.id] === c ? 'bg-raised' : 'bg-card'} ${marked && c === q.answer ? 'outline-2 outline-bulb' : ''}`}><input type="radio" name={`q${q.card.id}`} className="size-4 accent-bulb" checked={answers[q.card.id] === c} onChange={() => setAnswers({ ...answers, [q.card.id]: c })} />{c}</label>)}</div>
            : <TextInput aria-label={`Answer ${i + 1}`} placeholder="Type the answer" value={answers[q.card.id] ?? ''} onChange={(e) => setAnswers({ ...answers, [q.card.id]: e.target.value })} />}
          {marked && !right(q) && <p className="text-bad">The answer is {q.answer}</p>}
          {marked && right(q) && <p className="flex items-center gap-1.5 text-dim"><Check size={15} className="text-bulb" />Right</p>}
        </fieldset>
      ))}
      {!marked && <Button type="submit" tone="bulb" className="self-start">Check answers</Button>}
    </form>
  )
}

function Match({ cards, onDone }: { cards: Card[]; onDone: () => void }) {
  const deal = () => { const set = shuffle(cards).slice(0, 6); return shuffle(set.flatMap((c) => [{ id: c.id, side: 'f', text: c.front }, { id: c.id, side: 'b', text: c.back }])) }
  const [tiles, setTiles] = useState(deal)
  const [gone, setGone] = useState<number[]>([])
  const [picked, setPicked] = useState<string | null>(null)
  const [wrong, setWrong] = useState<string[]>([])
  const [started, setStarted] = useState(Date.now())
  const [time, setTime] = useState(0)
  const over = gone.length * 2 === tiles.length
  useEffect(() => { if (over) return; const timer = setInterval(() => setTime(Date.now() - started), 100); return () => clearInterval(timer) }, [over, started])
  const pick = (key: string) => {
    if (picked === null || picked === key) return setPicked(picked === key ? null : key)
    const [a, b] = [picked, key].map((k) => k.split(':'))
    setPicked(null)
    if (a[0] === b[0]) setGone([...gone, Number(a[0])])
    else { setWrong([picked, key]); setTimeout(() => setWrong([]), 450) }
  }
  if (over) return <Empty icon={Check} title={`Matched in ${(time / 1000).toFixed(1)} seconds`} actions={<><Button tone="bulb" onClick={() => { setTiles(deal()); setGone([]); setStarted(Date.now()); setTime(0) }}>Play again</Button><Button onClick={onDone}>Back to decks</Button></>}>Try to beat it.</Empty>
  return (
    <div className="flex max-w-4xl flex-col gap-4">
      <p className="text-dim tabular-nums">{(time / 1000).toFixed(1)} seconds</p>
      <div className="grid grid-cols-4 gap-3">
        {tiles.map((t) => { const key = `${t.id}:${t.side}`; return <button key={key} type="button" disabled={gone.includes(t.id)} aria-pressed={picked === key} onClick={() => pick(key)} className={`flex min-h-28 items-center justify-center overflow-hidden rounded-lg p-3 text-center font-semibold [overflow-wrap:anywhere] ${gone.includes(t.id) ? 'invisible' : picked === key ? 'bg-bulb text-black' : wrong.includes(key) ? 'bg-[#3a2325] text-bad' : 'bg-card hover:bg-raised'}`}><span className="line-clamp-5">{t.text}</span></button> })}
      </div>
    </div>
  )
}
