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
--
--   ::: {.slide-corner}
--   [3]{.page-num} [A]{.cp-letter}
--   :::
-- pins the markers to the upper-right corner of the slide. In PPTX they become
-- real positioned shapes (true border + shadow, number on top of the 📄).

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

local function Span(el)
  if el.classes:includes("big-emoji") then return big_emoji(el) end
  if el.classes:includes("page-num") then return page_num(el) end
  if el.classes:includes("cp-letter") then return cp_letter(el) end
  return nil
end

-- ---------------------------------------------------------------------------
-- Upper-right corner markers (::: {.slide-corner})
-- Slide size is 16:9 = 9144000 x 5143500 EMU (914400 EMU per inch).
local EMU = 914400
local SLIDE_W = 9144000
local shape_id = 900

local function next_id()
  shape_id = shape_id + 1
  return shape_id
end

-- A text box at (x, y) of size (w, h) in EMU. opts: fill, border, shadow
local function shape(name, x, y, w, h, runs, opts)
  local sppr = ""
  if opts.fill then
    sppr = sppr .. '<a:solidFill><a:srgbClr val="' .. opts.fill .. '"/></a:solidFill>'
  else
    sppr = sppr .. '<a:noFill/>'
  end
  if opts.border then
    sppr = sppr .. '<a:ln w="25400"><a:solidFill><a:srgbClr val="' .. opts.border .. '"/></a:solidFill></a:ln>'
  end
  if opts.shadow then
    sppr = sppr .. '<a:effectLst><a:outerShdw blurRad="0" dist="38100" dir="2700000" algn="tl" rotWithShape="0">'
      .. '<a:srgbClr val="' .. opts.shadow .. '"/></a:outerShdw></a:effectLst>'
  end
  return string.format(
    '<p:sp><p:nvSpPr><p:cNvPr id="%d" name="%s"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>'
    .. '<p:spPr><a:xfrm><a:off x="%d" y="%d"/><a:ext cx="%d" cy="%d"/></a:xfrm>'
    .. '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>%s</p:spPr>'
    .. '<p:txBody><a:bodyPr wrap="none" lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr"><a:noAutofit/></a:bodyPr>'
    .. '<a:lstStyle/><a:p><a:pPr algn="ctr"/>%s</a:p></p:txBody></p:sp>',
    next_id(), name, math.floor(x), math.floor(y), math.floor(w), math.floor(h), sppr, runs)
end

local function find_class(div, class)
  local found
  div:walk({ Span = function(sp)
    if not found and sp.classes:includes(class) then found = sp end
  end })
  return found
end

local function corner(div)
  if not div.classes:includes("slide-corner") then return nil end

  if quarto.doc.is_format("html") then
    return div   -- positioned by .slide-corner in aaic_slides_style.scss
  elseif quarto.doc.is_format("pptx") then
    local margin = 0.25 * EMU
    local top    = 0.2 * EMU
    local x      = SLIDE_W - margin   -- right edge; shapes are laid out right-to-left
    local xml    = ""

    local letter = find_class(div, "cp-letter")
    if letter then
      local side = 0.55 * EMU
      x = x - side
      xml = xml .. shape("Checkpoint letter", x, top, side, side,
        run(pandoc.utils.stringify(letter.content):upper(),
          { sz = 20, color = "FFFFFF", font = PIXEL }),
        { fill = ORANGE, border = DARK, shadow = DARK })
      x = x - 0.12 * EMU
    end

    local page = find_class(div, "page-num")
    if page then
      local w, h = 0.6 * EMU, 0.62 * EMU
      x = x - w
      local y = top - 0.04 * EMU
      xml = xml
        .. shape("Page icon", x, y, w, h, run("📄", { sz = 38 }), {})
        .. shape("Page number", x, y + 0.04 * EMU, w, h,
             run(pandoc.utils.stringify(page.content),
               { sz = 18, bold = true, color = DARK, font = PIXEL }), {})
    end
    return pandoc.RawBlock("openxml", xml)
  end
  return div
end

-- Corners first (they need the original spans), then the inline markers.
return {
  { Div = corner },
  { Span = Span },
}
