// Render terminates TLS. Only use this entry point behind the managed proxy.
import {service} from './service.mjs'
process.umask(0o077)
if(process.env.RENDER!=='true') throw Error('Use service.mjs on standalone hosts')
service(process.env).listen(Number(process.env.PORT||10000),'0.0.0.0')
