declare global { interface Window { billpayDevice?: { cue?:(options:{type:string;haptic:boolean;sound:boolean})=>Promise<void>; reminders?:(options:Record<string,string>)=>Promise<unknown>; fiscal?:(options:Record<string,string>)=>Promise<unknown>; connect?:(options:Record<string,string>)=>Promise<string>; request:(path:string, options:RequestInit)=>Promise<Response>; share?:(response:Response,filename:string)=>Promise<void> } } }
export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}

async function request(path: string, options: RequestInit = {}, workspace?: string) {
  const headers = new Headers(options.headers)
  if (options.body) headers.set('Content-Type', 'application/json')
  if (workspace) headers.set('X-Workspace', workspace)
  const response = await (window.billpayDevice?.request ?? fetch)('/api' + path, { ...options, headers })
  if (!response.ok) {
    const problem = await response.json<{ error?: string }>().catch(() => null)
    throw new ApiError(problem?.error ?? 'The request could not be completed. Try again.', response.status)
  }
  return response
}

export async function api<T>(path: string, options: RequestInit = {}, workspace?: string): Promise<T> {
  const response = await request(path, options, workspace)
  return response.json() as Promise<T>
}

export async function downloadPdf(id: string, filename: string, workspace: string) {
  const response = await request(`/documents/${id}/pdf`, {}, workspace)
  if (window.billpayDevice?.share) return window.billpayDevice.share(response,filename)
  const url = URL.createObjectURL(await response.blob())
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export const json = (value: unknown, method = 'POST'): RequestInit => ({ method, body: JSON.stringify(value) })

export function errorText(error: unknown) {
  if (error instanceof ApiError) return error.message
  return 'Could not reach BillPay Manager. Check your connection and try again.'
}

export interface Report {
  currency: 'USD' | 'ZWG'
  billed: number
  received: number
  outstanding: number
  invoices: number
}
