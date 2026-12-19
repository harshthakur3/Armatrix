import { Link } from 'react-router'
import logoUrl from '../assets/brand/arcmatrix-sand.svg'

export default function Logo({ height = 28 }) {
  return (
    <Link to="/" aria-label="Arcmatrix home" style={{ display: 'inline-flex', alignItems: 'center', minWidth: 0, height }}>
      <img src={logoUrl} alt="Arcmatrix" height={height} style={{ width: 'auto', maxWidth: '100%', objectFit: 'contain' }} />
    </Link>
  )
}
