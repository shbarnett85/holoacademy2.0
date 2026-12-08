import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { useStaffAuth } from '../../shared/hooks/useStaffAuth'

/* עטיפת route לעמודי צוות — דורש isStaff (אחרת ל-/staff/login עם שמירת המסך הנוכחי לחזרה).
   adminOnly / superAdminOnly לעמודי ניהול. */
export default function ProtectedRoute({
  children,
  adminOnly,
  superAdminOnly,
}: {
  children: ReactNode
  adminOnly?: boolean
  superAdminOnly?: boolean
}) {
  const { isStaff, isAdmin, isSuperAdmin } = useStaffAuth()
  const location = useLocation()
  if (!isStaff) {
    const returnTo = `${location.pathname}${location.search}`
    const next = returnTo && returnTo !== '/' ? `?next=${encodeURIComponent(returnTo)}` : ''
    return <Navigate to={`/staff/login${next}`} replace />
  }
  if (superAdminOnly && !isSuperAdmin) return <Navigate to="/creator/library" replace />
  if (adminOnly && !isAdmin) return <Navigate to="/creator/library" replace />
  return <>{children}</>
}
