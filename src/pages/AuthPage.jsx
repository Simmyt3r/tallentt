import AuthFormCard from '../components/AuthFormCard.jsx'
import '../styles/auth.css'

export default function AuthPage() {
  return (
    <main className="v9-shell">
      <div className="v9-logo" aria-label="ChombuTar">
        <img src="/logo.png" alt="ChombuTar" className="v9-logo-icon" />
        <div className="v9-logo-word">ChombuTar</div>
        <div className="v9-logo-tag">Own Your Spotlight</div>
      </div>

      <AuthFormCard />

      <p className="v9-outside-footer">© 2026 ChombuTar • Own Your Spotlight • signup V9</p>
    </main>
  )
}
