-- Slide markup helpers that work in both revealjs (HTML) and PowerPoint.
--
--   [🎯]{.big-emoji}              enlarged emoji (size="48" to override, in pt)
--   [3]{.page-num}                📄 page icon with the number on top
--   [A]{.cp-letter}               checkpoint-letter badge, styled like the
--                                 student workbook pages (.wb-cp-badge)
--
-- HTML: styling lives in aaic_slides_style.scss (.page-num, .cp-letter).
-- PPTX: CSS is ignored, so raw OpenXML runs are emitted instead. PowerPoint
--   cannot draw boxes/borders/shadows around inline text, so the badge is an
--   orange highlight behind white text, and the page number is drawn as a
--   superscript right after the 📄 icon. Sizes are in points (size="...").
-- Other formats (e.g. beamer PDF): the plain text is kept.

local ORANGE   = "E8542E"
local DARK     = "1F3A44"
local PIXEL    = "Press Start 2P"

local function esc(s)
  return (s:gsub("&", "&amp;"):gsub("<", "&lt;"):gsub(">", "&gt;"))
end

-- One OpenXML text run. opts: sz (pt), color, highlight, font, bold, baseline
local function run(text, opts)
  local attrs = { 'lang="en-US"' }
  if opts.sz then table.insert(attrs, string.format('sz="%d"', math.floor(opts.sz * 100))) end
  if opts.bold then table.insert(attrs, 'b="1"') end
  if opts.baseline then table.insert(attrs, string.format('baseline="%d"', opts.baseline)) end
  local inner = ""
  if opts.color then inner = inner .. '<a:solidFill><a:srgbClr val="' .. opts.color .. '"/></a:solidFill>' end
  if opts.highlight then inner = inner .. '<a:highlight><a:srgbClr val="' .. opts.highlight .. '"/></a:highlight>' end
  if opts.font then inner = inner .. '<a:latin typeface="' .. opts.font .. '"/>' end
  return string.format('<a:r><a:rPr %s>%s</a:rPr><a:t>%s</a:t></a:r>',
    table.concat(attrs, " "), inner, esc(text))
end

local function size_of(el, default)
  return tonumber(el.attributes["size"]) or default
end

local function big_emoji(el)
  local pt = size_of(el, 40)
  if quarto.doc.is_format("html") then
    el.attributes["size"] = nil
    el.attributes["style"] = "font-size: " .. pt .. "pt;"
    return el
  elseif quarto.doc.is_format("pptx") then
    return pandoc.RawInline("openxml", run(pandoc.utils.stringify(el.content), { sz = pt }))
  end
  return el.content
end

local function page_num(el)
  local n = pandoc.utils.stringify(el.content)
  if quarto.doc.is_format("html") then
    return pandoc.Span({
      pandoc.Span("📄", { class = "page-num-icon" }),
      pandoc.Span(n, { class = "page-num-n" }),
    }, { class = "page-num", title = "Workbook page " .. n })
  elseif quarto.doc.is_format("pptx") then
    local pt = size_of(el, 50)
    return pandoc.RawInline("openxml",
      run("📄", { sz = pt }) ..
      run(n, { sz = pt * 0.6, bold = true, color = DARK, font = PIXEL, baseline = 30000 }))
  end
  return pandoc.Inlines({ pandoc.Str("📄 p." .. n) })
end

local function cp_letter(el)
  local letter = pandoc.utils.stringify(el.content):upper()
  if quarto.doc.is_format("html") then
    return pandoc.Span(letter, { class = "cp-letter" })
  elseif quarto.doc.is_format("pptx") then
    local pt = size_of(el, 30)
    return pandoc.RawInline("openxml",
      run(" " .. letter .. " ", { sz = pt, bold = true, color = "FFFFFF", highlight = ORANGE, font = PIXEL }))
  end
  return pandoc.Inlines({ pandoc.Str(letter) })
end

function Span(el)
  if el.classes:includes("big-emoji") then return big_emoji(el) end
  if el.classes:includes("page-num") then return page_num(el) end
  if el.classes:includes("cp-letter") then return cp_letter(el) end
  return nil
end
