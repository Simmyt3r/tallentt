// Path: src/context/AuthContext.jsx
import { createContext, useContext, useEffect, useState, useCallback } from 'react'
import { api } from '../lib/api.js'
import { disablePushNotifications, syncPushSubscription } from '../lib/pushNotifications.js'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true) // true while we check for an existing session

  useEffect(() => {
    api
      .me()
      .then((data) => {
        setUser(data.user)
        syncPushSubscription()
      })
      .catch(() => setUser(null))
      .finally(() => setLoading(false))
  }, [])

  useEffect(()=>{
    if(!user?.id)return undefined
    const beat=()=>{if(document.visibilityState==='visible')api.heartbeatPresence().catch(()=>{})}
    beat()
    const interval=setInterval(beat,45000)
    document.addEventListener('visibilitychange',beat)
    return()=>{clearInterval(interval);document.removeEventListener('visibilitychange',beat)}
  },[user?.id])

  const register = useCallback(async (payload) => {
    const data = await api.register(payload)
    setUser(data.user)
    syncPushSubscription()
    return data.user
  }, [])

  const login = useCallback(async (payload) => {
    const data = await api.login(payload)
    setUser(data.user)
    syncPushSubscription()
    return data.user
  }, [])

  const googleAuth = useCallback(async (payload) => {
    const data = await api.googleAuth(payload)
    if (data.user) {
      setUser(data.user)
      syncPushSubscription()
    }
    return data
  }, [])

  const logout = useCallback(async () => {
    await disablePushNotifications().catch(() => {})
    await api.logout()
    setUser(null)
  }, [])

  const updateProfile = useCallback(async (payload) => {
    const data = await api.updateProfile(payload)
    setUser(data.user)
    return data.user
  }, [])

  // Re-fetches the signed-in user — used after wallet actions (top-up,
  // withdraw, funding an escrow from the wallet) so user.walletBalance
  // reflects the new balance without a full page reload.
  const refreshUser = useCallback(async () => {
    try {
      const data = await api.me()
      setUser(data.user)
      return data.user
    } catch {
      return null
    }
  }, [])

  return (
    <AuthContext.Provider value={{ user, loading, register, login, googleAuth, logout, updateProfile, refreshUser }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useOptionalAuth() { return useContext(AuthContext) }

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>')
  return ctx
}