import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Ban, Check, Pencil, UserCheck, UserMinus, X } from 'lucide-react'
import { OverflowMenu, RoundButton } from '@/ui/components/common/OverflowMenu'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'

/** The 14px line icon of every round button and menu item. */
const icon = { className: 'h-3.5 w-3.5', strokeWidth: 1.5, absoluteStrokeWidth: true } as const

/** The ⋯ menu of a friend: edit name, end the friendship, block. */
function FriendMenu({ onEditName, onUnfriend, onBlock }: { onEditName: () => void; onUnfriend: () => void; onBlock: () => void }) {
  const { t } = useTranslation()
  return (
    <OverflowMenu
      label={t('contacts.relation.moreActions')}
      items={[
        // Editing the name moves focus into the input, so the menu does not hand it back to ⋯.
        { label: t('contacts.relation.editName'), icon: <Pencil {...icon} />, onSelect: onEditName, movesFocus: true },
        { label: t('contacts.relation.unfriend'), icon: <UserMinus {...icon} />, onSelect: onUnfriend },
        { label: t('contacts.relation.block'), icon: <Ban {...icon} />, onSelect: onBlock },
      ]}
    />
  )
}

const ease = [0.2, 0, 0, 1] as const

/**
 * The name line of the edit sheet: avatar and name without a box, a pencil to edit in place.
 * A friend gets the merged line instead: a badge on the avatar, "mutual" text and the ⋯ menu.
 *
 * Going into edit mode keeps the text where it is: the name is a plain line or an input in the same box, the underline
 * grows under it (150ms), the label turns brand (120ms) and the pencil gives way to ✕ ✓ (✓ 30ms later). Leaving is 100ms.
 * Reduced motion drops the scale and the slide and keeps the colour and the fades.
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
  const reduceMotion = useReducedMotion()
  const [editing, setEditing] = useState(startEditing)
  const before = useRef(name)
  const input = useRef<HTMLInputElement>(null)

  const begin = () => { before.current = name; setEditing(true) }
  const cancel = () => { onNameChange(before.current); setEditing(false) }
  const confirm = () => { if (name.trim()) setEditing(false) }

  // The whole name is selected so typing replaces it; the caret is the browser's.
  useEffect(() => {
    if (!editing) return
    input.current?.focus()
    input.current?.select()
  }, [editing])

  const initial = (name.trim()[0] ?? '?').toUpperCase()
  const label = (
    <p className={`text-overline font-semibold transition-colors ${editing ? 'text-brand duration-[120ms]' : 'text-foreground-muted duration-100'}`}>
      {t('contacts.name')}
      <span aria-hidden={!editing} className={`ml-1 font-medium text-foreground-muted transition-opacity duration-100 ${editing ? 'opacity-100' : 'opacity-0'}`}>{name.length}/{maxLength}</span>
    </p>
  )
  const nameClass = 'w-full text-subtitle font-bold text-foreground'
  const slide = reduceMotion ? 0 : 4
  const appear = (delay: number) => ({ opacity: 1, x: 0, transition: { duration: 0.12, delay, ease } })

  return (
    <div className="flex items-center gap-3">
      <div className="relative shrink-0">
        <div className="flex h-11 w-11 items-center justify-center rounded-full bg-brand-50 text-subtitle font-bold text-brand">{initial}</div>
        {friendMenu && !editing && (
          <span className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full border-2 border-background-elevated bg-brand text-white">
            <UserCheck className="h-2 w-2" strokeWidth={2.5} aria-hidden />
          </span>
        )}
      </div>
      <div className="min-w-0 flex-1">
        {!friendMenu && label}
        {/* The 2px under the name is always there, so the text sits in the same place with or without the underline. */}
        <div className="relative pb-0.5">
          {editing ? (
            <input
              ref={input}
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
              className={`${nameClass} bg-transparent caret-brand placeholder:font-medium placeholder:text-foreground-muted focus:outline-none`}
            />
          ) : (
            <p className={`${nameClass} truncate`}>{name}</p>
          )}
          <motion.div
            aria-hidden
            initial={false}
            style={{ transformOrigin: 'left' }}
            animate={reduceMotion
              ? { scaleX: 1, opacity: editing ? 1 : 0, transition: { duration: editing ? 0.12 : 0.1 } }
              : { scaleX: editing ? 1 : 0, opacity: 1, transition: { duration: editing ? 0.15 : 0.1, ease } }}
            className="absolute inset-x-0 bottom-0 h-0.5 bg-brand"
          />
        </div>
        {friendMenu && (editing ? label : <p className="text-caption text-foreground-muted">{t('contacts.relation.mutual')}</p>)}
      </div>
      {/* One fixed-width slot, as wide as ✕ ✓: the pencil (or ⋯) and ✕ ✓ share its single cell and only cross-fade, so
          nothing in the row is measured or moved when they swap. */}
      <div className="grid shrink-0 justify-items-end">
        <AnimatePresence initial={false}>
          {editing ? (
            <motion.div key="edit" exit={{ opacity: 0, transition: { duration: 0.1 } }} className="col-start-1 row-start-1 flex">
              <motion.div initial={{ opacity: 0, x: slide }} animate={appear(0)}>
                <RoundButton label={t('common.cancel')} onClick={cancel}><X {...icon} /></RoundButton>
              </motion.div>
              <motion.div initial={{ opacity: 0, x: slide }} animate={appear(0.03)}>
                <RoundButton label={t('contacts.relation.nameConfirm')} onClick={confirm} disabled={!name.trim()} tone="brand"><Check {...icon} /></RoundButton>
              </motion.div>
            </motion.div>
          ) : (
            <motion.div key="start" initial={{ opacity: 0 }} animate={{ opacity: 1, transition: { duration: 0.1 } }} exit={{ opacity: 0, transition: { duration: 0.08 } }} className="col-start-1 row-start-1">
              {friendMenu ? (
                <FriendMenu onEditName={begin} onUnfriend={friendMenu.onUnfriend} onBlock={friendMenu.onBlock} />
              ) : (
                <RoundButton label={t('contacts.relation.editName')} onClick={begin}><Pencil {...icon} /></RoundButton>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  )
}
