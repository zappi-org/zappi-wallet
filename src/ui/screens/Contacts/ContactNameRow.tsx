import { forwardRef, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Ban, Check, MoreHorizontal, Pencil, UserCheck, UserMinus, X } from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'

/** A 28px round button with a 44px hit area. */
const RoundButton = forwardRef<HTMLButtonElement, {
  label: string
  onClick: () => void
  disabled?: boolean
  tone?: 'neutral' | 'brand'
  children: React.ReactNode
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onClick' | 'children'>>(function RoundButton({ label, onClick, disabled, tone = 'neutral', children, ...rest }, ref) {
  return (
    <button ref={ref} type="button" aria-label={label} onClick={onClick} disabled={disabled} className="group flex h-11 w-11 shrink-0 items-center justify-center disabled:opacity-40" {...rest}>
      <span className={`flex h-7 w-7 items-center justify-center rounded-full transition-colors duration-100 ${tone === 'brand' ? 'bg-brand text-white' : 'bg-foreground/[0.06] text-foreground-muted group-active:bg-foreground/[0.14]'}`}>
        {children}
      </span>
    </button>
  )
})

const icon = { className: 'h-3.5 w-3.5', strokeWidth: 1.5, absoluteStrokeWidth: true } as const

/** The ⋯ menu of a friend: edit name, end the friendship, block. */
function FriendMenu({ onEditName, onUnfriend, onBlock }: { onEditName: () => void; onUnfriend: () => void; onBlock: () => void }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const reduceMotion = useReducedMotion()
  const wrap = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)

  // Tapping outside closes the menu.
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [open])

  // Focus moves into the menu when it opens.
  useEffect(() => {
    if (open) wrap.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
  }, [open])

  const close = () => { setOpen(false); trigger.current?.focus() }
  const onMenuKey = (e: React.KeyboardEvent) => {
    const items = [...(wrap.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
    const at = items.indexOf(document.activeElement as HTMLElement)
    if (e.key === 'ArrowDown') { e.preventDefault(); items[(at + 1) % items.length]?.focus() }
    else if (e.key === 'ArrowUp') { e.preventDefault(); items[(at - 1 + items.length) % items.length]?.focus() }
    else if (e.key === 'Home') { e.preventDefault(); items[0]?.focus() }
    else if (e.key === 'End') { e.preventDefault(); items[items.length - 1]?.focus() }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() }
    else if (e.key === 'Tab') setOpen(false)
  }
  // Focus goes back to the ⋯ button, except when the action takes it elsewhere (editing the name).
  const pick = (action: () => void, refocus = true) => () => { setOpen(false); if (refocus) trigger.current?.focus(); action() }
  const itemClass = 'flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-caption font-medium text-foreground hover:bg-foreground/[0.04] focus:bg-foreground/[0.06] focus:outline-none'

  return (
    <div ref={wrap} className="relative">
      <RoundButton
        ref={trigger}
        label={t('contacts.relation.moreActions')}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <MoreHorizontal {...icon} />
      </RoundButton>
      <AnimatePresence>
        {open && (
          // Opens in 150ms from the button's corner (fade and scale 0.95 → 1), closes in 100ms by fading only.
          // Reduced motion drops the scale. The three items arrive together, never one after another.
          <motion.div
            role="menu"
            onKeyDown={onMenuKey}
            style={{ transformOrigin: 'top right' }}
            initial={{ opacity: 0, scale: reduceMotion ? 1 : 0.95 }}
            animate={{ opacity: 1, scale: 1, transition: { duration: 0.15, ease: [0.2, 0, 0, 1] } }}
            exit={{ opacity: 0, pointerEvents: 'none', transition: { duration: 0.1 } }}
            className="absolute right-0 top-full z-10 mt-1 w-44 rounded-card bg-background-card p-1 shadow-paper"
          >
            <button type="button" role="menuitem" onClick={pick(onEditName, false)} className={itemClass}><Pencil {...icon} />{t('contacts.relation.editName')}</button>
            <button type="button" role="menuitem" onClick={pick(onUnfriend)} className={itemClass}><UserMinus {...icon} />{t('contacts.relation.unfriend')}</button>
            <button type="button" role="menuitem" onClick={pick(onBlock)} className={itemClass}><Ban {...icon} />{t('contacts.relation.block')}</button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

/**
 * The name line of the edit sheet: avatar and name without a box, a pencil to edit in place.
 * A friend gets the merged line instead: a badge on the avatar, "mutual" text and the ⋯ menu.
 */
export function ContactNameRow({ name, onNameChange, maxLength, startEditing, friendMenu }: {
  name: string
  onNameChange: (name: string) => void
  maxLength: number
  /** A contact without a name starts in edit mode. */
  startEditing: boolean
  friendMenu?: { onUnfriend: () => void; onBlock: () => void }
}) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState(startEditing)
  const before = useRef(name)

  const begin = () => { before.current = name; setEditing(true) }
  const cancel = () => { onNameChange(before.current); setEditing(false) }
  const confirm = () => { if (name.trim()) setEditing(false) }

  const initial = (name.trim()[0] ?? '?').toUpperCase()
  const avatar = (
    <div className="relative shrink-0">
      <div className="flex h-11 w-11 items-center justify-center rounded-full bg-brand-50 text-subtitle font-bold text-brand">{initial}</div>
      {friendMenu && !editing && (
        <span className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full border-2 border-background-elevated bg-brand text-white">
          <UserCheck className="h-2 w-2" strokeWidth={2.5} aria-hidden />
        </span>
      )}
    </div>
  )

  if (editing) {
    return (
      <div className="flex items-center gap-3">
        {avatar}
        <div className="min-w-0 flex-1">
          <p className="text-overline font-semibold text-brand">
            {t('contacts.name')} <span className="ml-1 font-medium text-foreground-muted">{name.length}/{maxLength}</span>
          </p>
          <input
            autoFocus
            type="text"
            value={name}
            maxLength={maxLength}
            aria-label={t('contacts.name')}
            placeholder={t('contacts.namePlaceholder')}
            onChange={(e) => onNameChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); confirm() }
              else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel() }
            }}
            className="w-full border-b-2 border-brand bg-transparent pb-0.5 text-subtitle font-bold text-foreground caret-brand placeholder:font-medium placeholder:text-foreground-muted focus:outline-none"
          />
        </div>
        <RoundButton label={t('common.cancel')} onClick={cancel}><X {...icon} /></RoundButton>
        <RoundButton label={t('contacts.relation.nameConfirm')} onClick={confirm} disabled={!name.trim()} tone="brand"><Check {...icon} /></RoundButton>
      </div>
    )
  }

  return (
    <div className="flex items-center gap-3">
      {avatar}
      <div className="min-w-0 flex-1">
        {friendMenu ? (
          <>
            <p className="truncate text-subtitle font-bold text-foreground">{name}</p>
            <p className="text-caption text-foreground-muted">{t('contacts.relation.mutual')}</p>
          </>
        ) : (
          <>
            <p className="text-overline font-semibold text-foreground-muted">{t('contacts.name')}</p>
            <p className="truncate text-subtitle font-bold text-foreground">{name}</p>
          </>
        )}
      </div>
      {friendMenu ? (
        <FriendMenu onEditName={begin} onUnfriend={friendMenu.onUnfriend} onBlock={friendMenu.onBlock} />
      ) : (
        <RoundButton label={t('contacts.relation.editName')} onClick={begin}><Pencil {...icon} /></RoundButton>
      )}
    </div>
  )
}
