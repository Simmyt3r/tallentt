/**
 * Recognisable Asoo AI visual emblem:
 * Cobalt orbital disc (#0A13E6) representing Chombutar & CGTOIM,
 * paired with a warm gold four-point intelligence star (#F5B700).
 */
export default function AsooAiIcon({ size = 24, className = '' }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={className}
    >
      <rect width="36" height="36" rx="18" fill="#0A13E6" />
      <ellipse
        cx="18"
        cy="18"
        rx="12.5"
        ry="7"
        transform="rotate(-28 18 18)"
        stroke="#FFFFFF"
        strokeOpacity="0.45"
        strokeWidth="1.4"
      />
      <path
        d="M18 7.5L20.35 15.65L28.5 18L20.35 20.35L18 28.5L15.65 20.35L7.5 18L15.65 15.65L18 7.5Z"
        fill="#F5B700"
      />
      <circle cx="26.5" cy="10.5" r="2" fill="#FFFFFF" />
    </svg>
  )
}
