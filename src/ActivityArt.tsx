/** The same paper and pin motif marks each question type in the studio. */
export function ActivityArt({ type }: { type: "brainstorm" | "mcq" }) {
  return <svg className="activity-art" viewBox="0 0 130 110" fill="none" aria-hidden="true">
    {type === "brainstorm" ? <>
      <g transform="rotate(-14 49 56)">
        <rect x="14" y="21" width="69" height="64" rx="5" fill="#cca04f" opacity=".35"/>
        <rect x="13" y="17" width="69" height="64" rx="5" fill="#ffc64c"/>
        <path d="M25 33h34M25 40h21" stroke="#94630c" strokeWidth="3" strokeLinecap="round"/>
      </g>
      <g transform="rotate(8 76 57)">
        <path d="M43 25H111V81L97 96H43Z" fill="#a88752" opacity=".25"/>
        <path d="M41 25Q41 20 46 20H104Q109 20 109 25V76L94 91H46Q41 91 41 86Z" fill="#fffef7"/>
        <path d="M109 76H99Q94 76 94 81V91Z" fill="#ffdb89"/>
        <g stroke="#302a21" strokeWidth="2.7" strokeLinecap="round" strokeLinejoin="round">
          <path d="M69 65c0-5-7-6-7-15a12 12 0 1 1 24 0c0 8-7 10-7 15zM70 70h8m-6 5h4"/>
          <path d="m70 51 4 4 4-4m-4 4v9M54 50h-5m8-11-4-4m38 4 4-4m-2 15h5"/>
        </g>
      </g>
      <path d="m65 24 5-10" stroke="#39332c" strokeWidth="3" strokeLinecap="round"/>
      <circle cx="70" cy="15" r="8" fill="#ca4015"/><circle cx="71" cy="12" r="8" fill="#ff652b"/><circle cx="69" cy="10" r="2" fill="#ffb895"/>
    </> : <>
      <g transform="rotate(10 66 57)">
        <rect x="38" y="21" width="68" height="76" rx="6" fill="#655bd3" opacity=".22"/>
        <rect x="37" y="17" width="68" height="76" rx="6" fill="#9189ea"/>
      </g>
      <g transform="rotate(-8 61 56)">
        <rect x="23" y="20" width="72" height="78" rx="6" fill="#44399d" opacity=".15"/>
        <rect x="22" y="15" width="72" height="78" rx="6" fill="#fffefd"/>
        <g strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M52 36h28M52 54h21M52 72h25" stroke="#312f48"/>
          <circle cx="38" cy="36" r="5" stroke="#9189ea"/>
          <circle cx="38" cy="54" r="8" fill="#665acb"/><path d="m34 54 3 3 6-7" stroke="white"/>
          <circle cx="38" cy="72" r="5" stroke="#9189ea"/>
        </g>
      </g>
      <path d="m61 24 4-11" stroke="#39332c" strokeWidth="3" strokeLinecap="round"/>
      <circle cx="65" cy="13" r="8" fill="#cb421c"/><circle cx="66" cy="10" r="8" fill="#ff652b"/><circle cx="64" cy="8" r="2" fill="#ffb895"/>
    </>}
  </svg>;
}
