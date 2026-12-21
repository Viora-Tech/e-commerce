import type { PackageKind } from '@commerce/core'
import type { ReactNode } from 'react'

type PackagePictureProps = {
  kind: PackageKind
  /** `row`: 1rem, in the list's tile. `tile`: 3rem, on the type tiles of the popup. */
  size: 'row' | 'tile'
}

/** One drawn shape: its outline over the same shape in a light tint. */
const face = (d: string, tint: number) => (
  <>
    <path d={d} fill="currentColor" fillOpacity={tint} stroke="none" />
    <path d={d} />
  </>
)

/** The drawings from Figma ("Packages / Picture"), per size. */
const DRAWN: Record<PackagePictureProps['size'], Record<PackageKind, ReactNode>> = {
  row: {
    box: (
      <>
        {face('M8 2L14 5L8 8L2 5L8 2Z', 0.3)}
        {face('M2 5L8 8V14.3333L2 11.3333V5Z', 0.16)}
        {face('M14 5L8 8V14.3333L14 11.3333V5Z', 0.07)}
      </>
    ),
    envelope: (
      <>
        {face(
          'M2.66667 3.33333H13.3333C13.5986 3.33333 13.8529 3.43869 14.0404 3.62623C14.228 3.81376 14.3333 4.06812 14.3333 4.33333V11.6667C14.3333 11.9319 14.228 12.1862 14.0404 12.3738C13.8529 12.5613 13.5986 12.6667 13.3333 12.6667H2.66667C2.40145 12.6667 2.1471 12.5613 1.95956 12.3738C1.77202 12.1862 1.66667 11.9319 1.66667 11.6667V4.33333C1.66667 4.06812 1.77202 3.81376 1.95956 3.62623C2.1471 3.43869 2.40145 3.33333 2.66667 3.33333Z',
          0.1,
        )}
        {face('M1.93333 3.83333L8 8.66667L14.0667 3.83333', 0.22)}
      </>
    ),
    soft_package: (
      <>
        {face(
          'M3.66667 4.33333C2.66667 7.33333 2.66667 11 3.33333 14H12.6667C13.3333 11 13.3333 7.33333 12.3333 4.33333H3.66667Z',
          0.14,
        )}
        {face(
          'M3.66667 2H12.3333C12.4217 2 12.5065 2.03512 12.569 2.09763C12.6315 2.16014 12.6667 2.24493 12.6667 2.33333V4C12.6667 4.08841 12.6315 4.17319 12.569 4.2357C12.5065 4.29821 12.4217 4.33333 12.3333 4.33333H3.66667C3.57826 4.33333 3.49348 4.29821 3.43096 4.2357C3.36845 4.17319 3.33333 4.08841 3.33333 4V2.33333C3.33333 2.24493 3.36845 2.16014 3.43096 2.09763C3.49348 2.03512 3.57826 2 3.66667 2Z',
          0.32,
        )}
      </>
    ),
  },
  tile: {
    box: (
      <>
        {face('M24 6L42 15L24 24L6 15L24 6Z', 0.3)}
        {face('M6 15L24 24V43L6 34V15Z', 0.16)}
        {face('M42 15L24 24V43L42 34V15Z', 0.07)}
        <path
          d="M13 11.5L17 9.5L35 18.5V26L31 28V20.5L13 11.5Z"
          fill="currentColor"
          fillOpacity={0.55}
          stroke="none"
        />
      </>
    ),
    envelope: (
      <>
        {face(
          'M8 10H40C40.7957 10 41.5587 10.3161 42.1213 10.8787C42.6839 11.4413 43 12.2044 43 13V35C43 35.7956 42.6839 36.5587 42.1213 37.1213C41.5587 37.6839 40.7957 38 40 38H8C7.20435 38 6.44129 37.6839 5.87868 37.1213C5.31607 36.5587 5 35.7956 5 35V13C5 12.2044 5.31607 11.4413 5.87868 10.8787C6.44129 10.3161 7.20435 10 8 10Z',
          0.1,
        )}
        {face('M5.8 11.5L24 26L42.2 11.5', 0.22)}
        <path d="M27 31H38" strokeOpacity={0.5} />
      </>
    ),
    soft_package: (
      <>
        {face('M11 13C8 22 8 33 10 42H38C40 33 40 22 37 13H11Z', 0.14)}
        {face(
          'M11 6H37C37.2652 6 37.5196 6.10536 37.7071 6.29289C37.8946 6.48043 38 6.73478 38 7V12C38 12.2652 37.8946 12.5196 37.7071 12.7071C37.5196 12.8946 37.2652 13 37 13H11C10.7348 13 10.4804 12.8946 10.2929 12.7071C10.1054 12.5196 10 12.2652 10 12V7C10 6.73478 10.1054 6.48043 10.2929 6.29289C10.4804 6.10536 10.7348 6 11 6Z',
          0.32,
        )}
        <path d="M17 22H31V31H17V22Z" fill="currentColor" fillOpacity={0.45} stroke="none" />
      </>
    ),
  },
}

const BOX = {
  row: { side: 16, stroke: 1.2, className: 'size-4 shrink-0' },
  tile: { side: 48, stroke: 1.5, className: 'size-12 shrink-0' },
} as const

/** A box, an envelope or a soft package, drawn in the text colour around it. */
export default function PackagePicture({ kind, size }: PackagePictureProps) {
  // Render logic
  const { side, stroke, className } = BOX[size]
  return (
    <svg
      viewBox={`0 0 ${side} ${side}`}
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {DRAWN[size][kind]}
    </svg>
  )
}
