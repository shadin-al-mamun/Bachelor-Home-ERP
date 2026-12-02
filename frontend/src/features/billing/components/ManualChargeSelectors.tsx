import React, { useMemo, useState } from 'react'
import { Search, X, User, Tag, Plus, Check } from 'lucide-react'
import type { ChargeType } from '@/types/database'
import type { BoarderWithRelations } from '@/features/boarders/api/useBoarders'
import { convertBengaliDigits } from '@/utils/phone'
import {
  DEFAULT_CHARGE_TYPE_OPTIONS,
  useCustomChargeTypes,
  useCreateCustomChargeType,
  type CustomChargeTypeItem,
} from '../api/useBilling'

export function filterBoardersByQuery<
  T extends {
    full_name?: string | null
    boarder_code?: string | null
    phone_number?: string | null
    active_allocation?: any
  }
>(boarders: T[], searchQuery: string): T[] {
  const raw = searchQuery.trim()
  if (!raw) return boarders
  const qLower = raw.toLowerCase()
  const qDigits = convertBengaliDigits(raw).replace(/\D/g, '')

  return boarders.filter((b) => {
    const nameMatch = b.full_name?.toLowerCase().includes(qLower)
    const codeMatch = b.boarder_code?.toLowerCase().includes(qLower)
    const alloc = Array.isArray(b.active_allocation) ? b.active_allocation[0] : b.active_allocation
    const flatName = alloc?.seat?.room?.flat?.name?.toLowerCase() || ''
    const flatCode = alloc?.seat?.room?.flat?.flat_code?.toLowerCase() || ''
    const roomCode = alloc?.seat?.room?.room_code?.toLowerCase() || ''
    const locMatch = flatName.includes(qLower) || flatCode.includes(qLower) || roomCode.includes(qLower)

    const rawPhone = b.phone_number || ''
    const phoneNormalized = convertBengaliDigits(rawPhone).replace(/\D/g, '')
    const phoneMatch =
      rawPhone.toLowerCase().includes(qLower) ||
      (qDigits.length > 0 && phoneNormalized.includes(qDigits))

    return Boolean(nameMatch || codeMatch || locMatch || phoneMatch)
  })
}

interface SearchableBoarderSelectProps {
  boarders: BoarderWithRelations[]
  value: string
  onChange: (boarderId: string) => void
  disabled?: boolean
  required?: boolean
  showFlatInfo?: boolean
}

export const SearchableBoarderSelect: React.FC<SearchableBoarderSelectProps> = ({
  boarders,
  value,
  onChange,
  disabled = false,
  required = true,
  showFlatInfo = true,
}) => {
  const [searchQuery, setSearchQuery] = useState('')

  const filteredBoarders = useMemo(
    () => filterBoardersByQuery(boarders, searchQuery),
    [boarders, searchQuery]
  )

  const selectedBoarder = useMemo(
    () => boarders.find((b) => b.id === value) || null,
    [boarders, value]
  )

  return (
    <div className="space-y-2">
      <label className="text-xs font-semibold text-slate-300 flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5">
          <User className="w-3.5 h-3.5 text-rose-400" />
          বোর্ডার নির্বাচন করুন <span className="text-rose-400">*</span>
        </span>
        <span className="text-[10px] text-slate-400">
          {searchQuery.trim()
            ? `পাওয়া গেছে: ${filteredBoarders.length} / ${boarders.length} জন`
            : `মোট সক্রিয়: ${boarders.length} জন`}
        </span>
      </label>

      {!disabled && (
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="নাম, বোর্ডার কোড, মোবাইল বা ফ্ল্যাট দিয়ে খুঁজুন..."
            className="w-full pl-8 pr-8 py-2 rounded-xl bg-slate-900/90 border border-slate-700/90 text-white text-xs placeholder:text-slate-500 focus:outline-none focus:border-rose-500/70 focus:ring-1 focus:ring-rose-500/40"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white p-0.5"
              title="সার্চ মুছুন"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      <select
        required={required}
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs focus:outline-none focus:ring-2 focus:ring-rose-500/50"
      >
        <option value="">
          {filteredBoarders.length === 0
            ? '-- কোনো বোর্ডার পাওয়া যায়নি --'
            : '-- বোর্ডার বাছাই করুন --'}
        </option>
        {selectedBoarder && !filteredBoarders.some((b) => b.id === selectedBoarder.id) && (
          <option value={selectedBoarder.id}>
            {selectedBoarder.full_name} ({selectedBoarder.boarder_code})
            {showFlatInfo
              ? ` - ${selectedBoarder.active_allocation?.seat?.room?.flat?.name || 'ফ্ল্যাট নেই'} (${selectedBoarder.active_allocation?.seat?.room?.room_code || '-'})`
              : ` — ${selectedBoarder.phone_number}`}
          </option>
        )}
        {filteredBoarders.map((b) => (
          <option key={b.id} value={b.id}>
            {b.full_name} ({b.boarder_code})
            {showFlatInfo
              ? ` - ${b.active_allocation?.seat?.room?.flat?.name || 'ফ্ল্যাট নেই'} (${b.active_allocation?.seat?.room?.room_code || '-'})`
              : ` — ${b.phone_number}`}
          </option>
        ))}
      </select>
    </div>
  )
}

interface ChargeTypeSelectWithAddProps {
  selectedOptionKey: string
  onSelect: (optionKey: string, resolvedChargeType: ChargeType, customLabel?: string) => void
  required?: boolean
}

export const ChargeTypeSelectWithAdd: React.FC<ChargeTypeSelectWithAddProps> = ({
  selectedOptionKey,
  onSelect,
  required = true,
}) => {
  const { data: customTypes = [] } = useCustomChargeTypes()
  const createCustomTypeMutation = useCreateCustomChargeType()

  const [isAddingNew, setIsAddingNew] = useState(false)
  const [newTypeName, setNewTypeName] = useState('')
  const [newBaseType, setNewBaseType] = useState<ChargeType>('OTHER')
  const [addError, setAddError] = useState<string | null>(null)

  const handleSelectChange = (val: string) => {
    if (val.startsWith('CUSTOM:')) {
      const customId = val.replace('CUSTOM:', '')
      const found = customTypes.find((c: CustomChargeTypeItem) => c.id === customId)
      if (found) {
        onSelect(val, found.baseChargeType, found.label)
        return
      }
    }
    onSelect(val, val as ChargeType)
  }

  const handleCreateCustomType = async () => {
    setAddError(null)
    if (!newTypeName.trim()) {
      setAddError('নতুন ধরনের নাম লিখুন।')
      return
    }
    try {
      const created = await createCustomTypeMutation.mutateAsync({
        label: newTypeName.trim(),
        baseChargeType: newBaseType,
      })
      const newKey = `CUSTOM:${created.id}`
      onSelect(newKey, created.baseChargeType, created.label)
      setNewTypeName('')
      setNewBaseType('OTHER')
      setIsAddingNew(false)
    } catch (err: unknown) {
      setAddError(err instanceof Error ? err.message : 'ধরন যুক্ত করতে সমস্যা হয়েছে।')
    }
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
          <Tag className="w-3.5 h-3.5 text-indigo-400" />
          চার্জের ধরন <span className="text-rose-400">*</span>
        </label>
        <button
          type="button"
          onClick={() => {
            setIsAddingNew((v) => !v)
            setAddError(null)
          }}
          className="text-[11px] font-semibold text-indigo-300 hover:text-indigo-200 flex items-center gap-1 px-2 py-0.5 rounded-lg bg-indigo-500/10 border border-indigo-500/30 transition-colors cursor-pointer"
        >
          <Plus className="w-3 h-3" />
          {isAddingNew ? 'বন্ধ করুন' : 'নতুন ধরন যোগ করুন'}
        </button>
      </div>

      <select
        required={required}
        value={selectedOptionKey}
        onChange={(e) => handleSelectChange(e.target.value)}
        className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs focus:outline-none focus:ring-2 focus:ring-rose-500/50"
      >
        {DEFAULT_CHARGE_TYPE_OPTIONS.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
        {customTypes.length > 0 && (
          <optgroup label="কাস্টম চার্জের ধরন">
            {customTypes.map((c) => (
              <option key={c.id} value={`CUSTOM:${c.id}`}>
                {c.label}
              </option>
            ))}
          </optgroup>
        )}
      </select>

      {isAddingNew && (
        <div className="p-3 rounded-xl bg-slate-900/95 border border-indigo-500/30 space-y-2.5 mt-1.5">
          <div className="space-y-1">
            <label className="text-[11px] font-medium text-indigo-300 block">
              নতুন চার্জের ধরনের নাম *
            </label>
            <input
              type="text"
              value={newTypeName}
              onChange={(e) => setNewTypeName(e.target.value)}
              placeholder="যেমন: লন্ড্রি ফি / ওয়াইফাই চার্জ / চাবি ফি"
              className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white text-xs focus:outline-none focus:border-indigo-400"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-medium text-slate-400 block">
              হিসাবের মূল খাত (Accounting Category)
            </label>
            <select
              value={newBaseType}
              onChange={(e) => setNewBaseType(e.target.value as ChargeType)}
              className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-slate-200 text-[11px] focus:outline-none focus:border-indigo-400"
            >
              <option value="OTHER">অন্যান্য সার্ভিস ফি (Other)</option>
              <option value="UTILITY">ইউটিলিটি চার্জ (Utility)</option>
              <option value="PENALTY">জরিমানা / লেট ফি (Penalty)</option>
              <option value="MEAL">খাবার সমন্বয় (Meal)</option>
              <option value="ADMISSION_FEE">সার্ভিস / ভর্তি চার্জ (Admission Fee)</option>
              <option value="SECURITY_DEPOSIT">জামানত (Security Deposit)</option>
            </select>
          </div>

          {addError && <p className="text-[11px] text-rose-400">{addError}</p>}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setIsAddingNew(false)
                setAddError(null)
              }}
              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-medium cursor-pointer"
            >
              বাতিল
            </button>
            <button
              type="button"
              onClick={handleCreateCustomType}
              disabled={createCustomTypeMutation.isPending}
              className="px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
            >
              <Check className="w-3 h-3" />
              {createCustomTypeMutation.isPending ? 'যুক্ত হচ্ছে...' : 'যোগ করুন'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
