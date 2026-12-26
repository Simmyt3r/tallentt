import Showroom from '../components/Showroom'
import ContextualMatchesRail from '../components/ContextualMatchesRail.jsx'

export default function ShowroomPage() {
  return (
    <>
      <ContextualMatchesRail surface="showroom" />
      <Showroom />
    </>
  )
}