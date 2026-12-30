'use client'
import { useState } from 'react'
import { supabase } from '@/lib/supabase'
import { Button, Card, Field, Input } from './ui'
export function Login() {
  const [mode, setMode] = useState<'in' | 'up' | 'reset'>('in'), [email, setEmail] = useState(''), [pw, setPw] = useState(''), [msg, setMsg] = useState<{ t: string; bad?: boolean } | null>(null), [busy, setBusy] = useState(false)
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setMsg(null); const redirect = window.location.origin
    const r = mode === 'in' ? await supabase.auth.signInWithPassword({ email, password: pw }) : mode === 'up' ? await supabase.auth.signUp({ email, password: pw, options: { emailRedirectTo: redirect } }) : await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${redirect}/settings?tab=account` })
    setBusy(false)
    if (r.error) setMsg({ t: /Invalid login/.test(r.error.message) ? 'That email and password do not match.' : /not confirmed/i.test(r.error.message) ? 'Open the confirmation link in your email first.' : r.error.message, bad: true })
    else if (mode === 'up') { setMsg({ t: 'Check your email and open the confirmation link, then sign in here.' }); setMode('in') } else if (mode === 'reset') setMsg({ t: 'If this email has an account, a reset link is on its way.' })
  }
  const t = { in: 'Sign in', up: 'Create your account', reset: 'Reset your password' }[mode]
  return <main className="grid min-h-dvh place-items-center p-4"><div className="w-full max-w-sm"><p className="mb-1 text-sm font-semibold">Sales & SKU Tracker</p><p className="mb-6 text-sm text-muted">Shopee, Lazada, TikTok Shop, Kala Health and Singapaw</p>
    <Card className="p-5"><h1 className="mb-4 text-lg font-semibold">{t}</h1><form onSubmit={go} className="space-y-4"><Field label="Email"><Input type="email" required autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} /></Field>
      {mode !== 'reset' && <Field label="Password" hint={mode === 'up' ? 'At least 8 characters' : undefined}><Input type="password" required minLength={mode === 'up' ? 8 : undefined} autoComplete={mode === 'up' ? 'new-password' : 'current-password'} value={pw} onChange={e => setPw(e.target.value)} /></Field>}
      {msg && <p role="status" className={msg.bad ? 'text-sm text-low' : 'text-sm text-muted'}>{msg.t}</p>}<Button type="submit" v="primary" busy={busy} className="w-full">{mode === 'reset' ? 'Send reset link' : t}</Button></form></Card>
    <div className="mt-4 flex justify-between text-[13px] text-muted">{mode === 'in' ? <><button onClick={() => { setMode('up'); setMsg(null) }} className="hover:text-ink">Create an account</button><button onClick={() => { setMode('reset'); setMsg(null) }} className="hover:text-ink">Forgot password</button></> : <button onClick={() => { setMode('in'); setMsg(null) }} className="hover:text-ink">Back to sign in</button>}</div></div></main>
}
