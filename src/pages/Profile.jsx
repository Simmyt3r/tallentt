// Path: src/pages/Profile.jsx
import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { api } from '../lib/api'
import ProfileView from '../components/profile/ProfileView.jsx'
import EditProfileForm from '../components/profile/EditProfileForm.jsx'
import CompactPageHeader from '../components/CompactPageHeader.jsx'

const EMPTY_DATA = { portfolio: [], gallery: [], reputation: null, hats: { talent: [], client: [] }, niches: [], isVerified: false, businessVerified:false, rating: 0, ratedHatsCount: 0, orbit: null, performance:null }

export default function Profile() {
  const { user } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const editing = searchParams.get('edit') === '1'
  const setEditing = (value) => {
    const next = new URLSearchParams(searchParams)
    if (value) next.set('edit', '1')
    else next.delete('edit')
    setSearchParams(next, { replace: true })
  }
  const [loading, setLoading] = useState(true)
  const [data, setData] = useState(EMPTY_DATA)

  const load = useCallback(async (username) => {
    setLoading(true)
    try {
      const res = await api.getUserProfile(username)
      setData({
        portfolio: res.portfolio || [],
        gallery: res.gallery || [],
        reputation: res.reputation || null,
        hats: res.hats || { talent: [], client: [] },
        isVerified: !!res.isVerified,
        businessVerified: res.user?.isBusinessVerified===true,
        rating: res.rating || 0,
        ratedHatsCount: res.ratedHatsCount || 0,
        orbit: res.orbit || null,
        performance: res.performance || null,
        employment: res.employment || null,
        niches: res.niches || [],
      })
    } catch (err) {
      // Own profile should never genuinely 404 — degrade to an empty
      // Portfolio/Hats/Reviews state rather than crashing the page; the
      // identity half of the page still renders fine from AuthContext.
      console.error('Failed to load profile data:', err)
      setData(EMPTY_DATA)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (user?.username) load(user.username)
  }, [user?.username, load])

  if (!user) return null

  if (editing) {
    return (
      <>
        <CompactPageHeader title="Edit Profile" showSearch={false}/>
        <EditProfileForm
          user={user}
          onCancel={() => setEditing(false)}
          onSaved={() => setEditing(false)}
        />
      </>
    )
  }

  return (
    <>
      <CompactPageHeader title="My Profile" showSearch={false}/>
      <ProfileView
        key={user.username}
        status={loading ? 'loading' : 'ready'}
        isOwner
        profileUser={user}
        portfolio={data.portfolio}
        gallery={data.gallery}
        reputation={data.reputation}
        hats={data.hats}
        isVerified={data.isVerified}
        businessVerified={data.businessVerified}
        rating={data.rating}
        ratedHatsCount={data.ratedHatsCount}
        orbit={data.orbit}
        performance={data.performance}
        employment={data.employment}
        niches={data.niches}
        onNichesUpdated={() => load(user.username)}
        onEditClick={() => setEditing(true)}
      />
    </>
  )
}
