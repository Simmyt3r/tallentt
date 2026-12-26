// Path: src/pages/VaultRoom.jsx
import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Award, Crown, Lock, ShieldCheck, Trophy } from 'lucide-react'
import CompactPageHeader from '../components/CompactPageHeader.jsx'
import Vault3DRoom from '../components/Vault3DRoom.jsx'
import { api } from '../lib/api.js'

export default function VaultRoom() {
  const { username } = useParams()
  const [vault, setVault] = useState(null)
  const [selectedAward, setSelectedAward] = useState(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const loadAll = useCallback(async () => {
    try {
      const vaultData = await api.getStageVault(username || '')
      setVault(vaultData)
      setSelectedAward((prev) => prev || vaultData.achievements?.[0] || null)
      setError('')
    } catch (err) {
      setError(err.message || 'Could not load Vault.')
    } finally {
      setLoading(false)
    }
  }, [username])

  useEffect(() => {
    setLoading(true)
    setSelectedAward(null)
    loadAll()
  }, [loadAll])

  async function savePrivacy(next) {
    if (saving || !vault?.is_owner) return
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const res = await api.updateVaultPrivacy({
        visibility: next.visibility ?? vault.privacy.visibility,
        room_theme: next.room_theme ?? vault.privacy.room_theme,
        allow_3d_inspection: next.allow_3d_inspection ?? vault.privacy.allow_3d_inspection,
        show_on_hall_of_fame: next.show_on_hall_of_fame ?? vault.privacy.show_on_hall_of_fame,
      })
      setVault((v) => ({ ...v, privacy: res.privacy }))
      setNotice('Vault privacy settings saved.')
    } catch (err) {
      setError(err.message || 'Could not update Vault privacy.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <main className="mx-auto max-w-[1040px] space-y-5 pb-10">
      <CompactPageHeader title="My Vault" icon={Crown} />
      <div className="flex flex-wrap items-center justify-between gap-3 text-[12px] font-semibold">
        <Link to="/hall-of-fame" className="text-[#0A13E6] hover:underline">
          View public Hall of Fame →
        </Link>
        <div className="flex items-center gap-4">
          <Link to="/live/competitions" className="text-[#0A13E6] hover:underline">
            Stage Competitions
          </Link>
          <Link to="/stage/games" className="text-[#0A13E6] hover:underline">
            Game Challenges
          </Link>
          {vault?.owner?.username && (
            <Link to={`/work-pass/${encodeURIComponent(vault.owner.username)}`} className="text-[#0A13E6] hover:underline">
              Open Niche Card
            </Link>
          )}
        </div>
      </div>

      {error && (
        <div role="alert" className="flex items-center gap-2 rounded-2xl border border-red-200 bg-red-50 p-4 text-[13px] font-semibold text-red-700">
          <Lock size={16} />
          <span>{error}</span>
        </div>
      )}
      {notice && <p role="status" className="rounded-xl bg-[#EEF1FF] p-3 text-[12px] font-bold text-[#0A13E6]">{notice}</p>}
      {loading && <p className="py-8 text-[13px] text-black/50">Entering 3D Vault sanctuary…</p>}

      {vault && (
        <>
          <section className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
            <Vault3DRoom
              achievements={vault.achievements || []}
              theme={vault.privacy.room_theme}
              allow3d={vault.privacy.allow_3d_inspection}
              selectedId={selectedAward?.id || null}
              onSelect={setSelectedAward}
              ownerUsername={vault.owner.username}
              workPassTier={vault.owner.work_pass_tier}
            />

            <aside className="space-y-4">
              {vault.is_owner && (
                <div className="space-y-3 rounded-2xl border border-black/10 bg-white p-4">
                  <h2 className="flex items-center gap-1.5 text-[14px] font-black text-[#111837]">
                    <Lock size={14} className="text-[#0A13E6]" />
                    Visibility (open by default)
                  </h2>
                  <label className="block text-[12px] font-bold">
                    Who can view this Vault
                    <select
                      disabled={saving}
                      value={vault.privacy.visibility}
                      onChange={(e) => savePrivacy({ visibility: e.target.value })}
                      className="mt-1 h-10 w-full rounded-xl border border-black/20 bg-white px-3 text-[12px]"
                    >
                      <option value="public">Open (default — view-only)</option>
                      <option value="associates">Accepted Associates only</option>
                      <option value="private">Private (Owner only)</option>
                    </select>
                  </label>
                  <label className="block text-[12px] font-bold">
                    3D Room Architecture
                    <select
                      disabled={saving}
                      value={vault.privacy.room_theme}
                      onChange={(e) => savePrivacy({ room_theme: e.target.value })}
                      className="mt-1 h-10 w-full rounded-xl border border-black/20 bg-white px-3 text-[12px]"
                    >
                      <option value="obsidian">Obsidian Sanctuary</option>
                      <option value="ivory">Ivory Gallery</option>
                      <option value="cobalt">Royal Cobalt</option>
                    </select>
                  </label>
                  <label className="flex items-center gap-2 text-[12px] font-semibold text-black/75">
                    <input
                      type="checkbox"
                      checked={vault.privacy.show_on_hall_of_fame}
                      disabled={saving}
                      onChange={(e) => savePrivacy({ show_on_hall_of_fame: e.target.checked })}
                    />
                    Appear in Hall of Fame ranking
                  </label>
                </div>
              )}

              <div className="space-y-2 rounded-2xl border border-black/10 bg-white p-4">
                <h2 className="flex items-center gap-1.5 text-[14px] font-black text-[#111837]">
                  <ShieldCheck size={15} className="text-[#0A13E6]" />
                  Permanent Award Metadata
                </h2>
                {selectedAward ? (
                  <div className="space-y-2 text-[12px]">
                    <p className="font-black text-[#111837]">{selectedAward.title}</p>
                    <p className="text-black/60">
                      {selectedAward.tier} · +{selectedAward.points} pts ·{' '}
                      {new Date(selectedAward.awarded_at).toLocaleDateString()}
                    </p>
                    <dl className="space-y-1 rounded-xl bg-[#F8F9FC] p-3 text-[11px]">
                      <div className="flex justify-between gap-2">
                        <dt className="text-black/55">Permanent</dt>
                        <dd className="font-bold text-[#0A13E6]">Lifetime Niche Card record</dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-black/55">Category</dt>
                        <dd className="font-semibold">{selectedAward.category.replace(/_/g, ' ')}</dd>
                      </div>
                      {Object.entries(selectedAward.award_metadata || {}).map(([k, v]) => (
                        <div key={k} className="flex justify-between gap-2">
                          <dt className="text-black/55">{k.replace(/_/g, ' ')}</dt>
                          <dd className="truncate font-semibold text-[#111837]">
                            {v == null ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v)}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                ) : (
                  <p className="text-[12px] text-black/55">
                    Select any 3D trophy or lifetime achievement below to view its immutable record.
                  </p>
                )}
              </div>
            </aside>
          </section>

          <section className="space-y-3 rounded-2xl border border-black/10 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-[15px] font-black text-[#111837]">
                <Award size={16} className="text-[#0A13E6]" />
                Lifetime Niche Card Achievements ({vault.achievements?.length || 0})
              </h2>
              <span className="text-[12px] font-bold tabular-nums text-[#0A13E6]">
                {vault.stats.total_points} lifetime pts
              </span>
            </div>
            {(vault.achievements || []).length === 0 ? (
              <p className="text-[12px] text-black/55">
                Win Stage Competitions or Chess/Draughts challenges to mint permanent trophies into your Vault.
              </p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {vault.achievements.map((ach) => (
                  <button
                    key={ach.id}
                    type="button"
                    onClick={() => setSelectedAward(ach)}
                    className={`rounded-xl border p-3.5 text-left transition ${
                      selectedAward?.id === ach.id ? 'border-[#0A13E6] bg-[#EEF1FF]/60' : 'border-black/10 bg-white hover:border-[#0A13E6]/50'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[11px] font-bold">
                      <span className="text-[#0A13E6]">{ach.tier}</span>
                      <span className="tabular-nums text-black/55">+{ach.points} pts</span>
                    </div>
                    <p className="mt-1 text-[13px] font-black text-[#111837]">{ach.title}</p>
                    <p className="mt-1 text-[11px] text-black/55">
                      {new Date(ach.awarded_at).toLocaleDateString()} · Immutable
                    </p>
                  </button>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-black/10 bg-[#FAFAF8] p-4 text-[12px]">
        <div className="flex items-center gap-2 font-semibold text-black/75">
          <Trophy size={16} className="text-[#7A5200]" />
          <span>My Vault is your personal trophy room. Hall of Fame is a separate public destination under Explore.</span>
        </div>
        <Link to="/hall-of-fame" className="rounded-full bg-[#7A5200] px-4 py-2 text-[11.5px] font-bold text-white">
          Open Hall of Fame
        </Link>
      </section>
    </main>
  )
}
