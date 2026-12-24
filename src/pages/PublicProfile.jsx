// Path: src/pages/PublicProfile.jsx
import { useEffect, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { api } from '../lib/api'
import ProfileView from '../components/profile/ProfileView.jsx'
import EditProfileForm from '../components/profile/EditProfileForm.jsx'
import CompactPageHeader from '../components/CompactPageHeader.jsx'

export default function PublicProfile() {
  const { username } = useParams()
  const [params]=useSearchParams()
  const { user } = useAuth()
  const [status, setStatus] = useState('loading') // loading | not-found | ready
  const [profile, setProfile] = useState(null)
  const [editing, setEditing] = useState(false)

  const [reloadTick, setReloadTick] = useState(0)

  const isOwnUsername = !!user && user.username?.toLowerCase() === username?.toLowerCase()

  useEffect(() => {
    let cancelled = false
    setStatus('loading')
    setEditing(false)
    if (!username) {
      setStatus('not-found')
      return
    }
    api
      .getUserProfile(username)
      .then((res) => {
        if (cancelled) return
        setProfile(res)
        setStatus('ready')
      })
      .catch((err) => {
        if (cancelled) return
        console.error('Failed to load public profile:', err)
        setStatus('not-found')
      })
    return () => {
      cancelled = true
    }
  }, [username, reloadTick])

  if (status === 'ready' && isOwnUsername && editing) {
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

  // Visiting your own shared profile link shows the same identity data
  // AuthContext already has (freshest right after an edit) instead of the
  // just-fetched copy, with owner controls enabled.
  const profileUser = status === 'ready' ? (isOwnUsername ? user : profile.user) : null

  return (
    <>
      <CompactPageHeader title={isOwnUsername ? 'My Profile' : 'Profile'} showSearch={!isOwnUsername}/>
      {params.get('welcome')==='1'&&status==='ready'&&<p role="status" className="mb-3 rounded-2xl bg-[#FFF2D2] p-4 text-[13px] font-bold text-black/80">
        Welcome! You are back with {profileUser?.fullName||profileUser?.username||username}.
        {params.get('keepup')==='1'&&<span className="ml-2 font-black text-green-800">✓ Keeping Up</span>}
      </p>}
      <ProfileView
        key={username}
        status={status}
        isOwner={isOwnUsername}
        profileUser={profileUser}
        portfolio={profile?.portfolio}
        gallery={profile?.gallery}
        reputation={profile?.reputation}
        hats={profile?.hats}
        isVerified={profile?.isVerified}
        businessVerified={profile?.user?.isBusinessVerified===true}
        rating={profile?.rating}
        ratedHatsCount={profile?.ratedHatsCount}
        orbit={profile?.orbit}
        performance={profile?.performance}
        employment={profile?.employment}
        homePosts={profile?.homePosts || []}
        niches={profile?.niches || []}
        onNichesUpdated={() => setReloadTick((t) => t + 1)}
        onEditClick={() => setEditing(true)}
      />
    </>
  )
}
