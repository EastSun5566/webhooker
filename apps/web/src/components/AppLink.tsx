import type { MouseEvent, ReactNode } from 'react'

export function AppLink({
  to,
  navigate,
  className,
  children,
}: Readonly<{
  to: string
  navigate: (path: string) => void
  className?: string
  children: ReactNode
}>): React.JSX.Element {
  const handleClick = (event: MouseEvent<HTMLAnchorElement>): void => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return
    }

    event.preventDefault()
    navigate(to)
  }

  return (
    <a href={to} className={className} onClick={handleClick}>
      {children}
    </a>
  )
}
