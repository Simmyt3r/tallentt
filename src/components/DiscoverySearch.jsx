import {Search} from 'lucide-react'
import {forwardRef,useRef} from 'react'

// Shared search input for BentoField and Showroom: one recognisable shape,
// accessible label and keyboard behavior. No floating X or browser-native clear button.
const DiscoverySearch=forwardRef(function DiscoverySearch({
  value,onChange,placeholder='Search Hats and creators…',label='Search Hats and creators',
  id,className='',onClear,onSubmit,
},ref){
  const inputRef=useRef(null)
  const assignRef=node=>{
    inputRef.current=node
    if(typeof ref==='function')ref(node)
    else if(ref)ref.current=node
  }
  function handleIconClick(){
    if(onSubmit&&String(value||'').trim())onSubmit(value)
    else inputRef.current?.focus()
  }
  return <div className={`relative min-w-0 ${className}`}>
    <button type="button" onClick={handleIconClick} aria-label={label?`Submit ${label}`:'Submit search'}
      className="absolute left-1 top-1/2 -translate-y-1/2 grid h-7 w-7 place-items-center rounded-full text-black/45 hover:text-[#0A13E6] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0A13E6]">
      <Search aria-hidden="true" size={15}/>
    </button>
    <input ref={assignRef} id={id} type="text" inputMode="search" autoComplete="off" aria-label={label} value={value}
      onChange={event=>onChange(event.target.value)} placeholder={placeholder}
      className="h-9 w-full min-w-0 rounded-full border border-black/20 bg-white pl-9 pr-3 text-[13px] font-medium outline-none focus:border-[#0A13E6]/60 focus:ring-2 focus-visible:ring-0 focus:ring-[#0A13E6]/10"
      onKeyDown={event=>{if(event.key==='Escape'&&value){onChange('');onClear?.()}else if(event.key==='Enter'&&onSubmit){event.preventDefault();onSubmit(value)}}}/>
  </div>
})
export default DiscoverySearch
