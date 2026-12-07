import type { Metadata } from 'next'
import { Inter } from 'next/font/google'
import './globals.css'
import { Toaster } from '@/components/ui/sonner'
import { EnterKeyNavigation } from '@/components/shared/EnterKeyNavigation'
import { ListRowKeyNav } from '@/components/shared/ListRowKeyNav'

const inter = Inter({ subsets: ['latin'] })

export const metadata: Metadata = {
  title: 'Shelf Pharma ERP',
  description: 'Pharmaceutical Distribution ERP — PECHS Ext. Block 6, Karachi',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className={`${inter.className} antialiased`}>
        {children}
        <EnterKeyNavigation />
        <ListRowKeyNav />
        <Toaster position="top-right" />
      </body>
    </html>
  )
}
