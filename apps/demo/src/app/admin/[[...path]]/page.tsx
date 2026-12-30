import 'iku-cms/studio.css'
import { adminMetadata, adminPage } from '@/iku'
import { LoginBackground } from '@/login-background'
import Studio from '@/studio'

export const metadata = adminMetadata
export default adminPage(Studio, { loginBackground: <LoginBackground /> })
