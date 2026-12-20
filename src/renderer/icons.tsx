// A generic gamepad, not the Godot logo.
export function GodotIcon({ className }: { className?: string } = {}) {
  return (
    <svg className={className} width="1.25rem" height="1.25rem" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M7 7h10a5 5 0 0 1 4.9 6l-.8 3.6a2.5 2.5 0 0 1-4.3 1.1L14.6 15H9.4l-2.2 2.7a2.5 2.5 0 0 1-4.3-1.1L2.1 13A5 5 0 0 1 7 7Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"/>
      <path d="M7.5 10v3M6 11.5h3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
      <circle cx="15.5" cy="10.5" r="1" fill="currentColor"/>
      <circle cx="17.5" cy="12.5" r="1" fill="currentColor"/>
    </svg>
  )
}
