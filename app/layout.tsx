import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'
import './globals.css'
import { Shell } from '@/components/shell'
export const metadata: Metadata = { title: 'Sales & SKU Tracker', description: 'Daily and monthly sales across Shopee, Lazada, TikTok Shop and Shopify.', robots: { index: false, follow: false } }
export const viewport: Viewport = { width: 'device-width', initialScale: 1 }
export default function Root({ children }: { children: ReactNode }) { return <html lang="en-SG"><body><Shell>{children}</Shell></body></html> }
