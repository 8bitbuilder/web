-- Slide markup helpers that work in both revealjs (HTML) and PowerPoint.
--
--   [🎯]{.big-emoji}              enlarged emoji (size="48" to override, in pt)
--   [3]{.page-num}                💻 computer-workbook page: laptop icon with
--                                 the number on top
--   [3]{.ws-num}                  ✏️ paper-worksheet marker: a dashed "paper
--                                 tag" with a pencil and the text (3, Q3, ...)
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
--   ::: {.slide-corner}
--   [Q2]{.ws-num} [2]{.page-num} [A]{.cp-letter}   (both kinds: yellow paper
--                                                   + blue computer panels)
--   :::
-- pins the markers to the upper-right corner of the slide. In PPTX they become
-- real positioned shapes (true border + shadow, number on top of the 📄).
-- A slide that has a .slide-corner block is treated as a checkpoint slide: its
-- title gets the light-blue (.ltblue-container) band behind it. HTML: the
-- heading gets .checkpoint-slide (styled in aaic_slides_style.scss). PPTX: the
-- normal title is replaced by a drawn band shape holding the title text, since
-- added shapes can only sit on top of the template's title, never behind it.
-- If the corner holds only a .ws-num (worksheet, no computer markers), the band
-- is the worksheet yellow instead (.worksheet-slide in HTML). If it holds both,
-- the band is grey and its right end becomes a yellow (paper) panel and a blue
-- (computer) panel, each the full height of the band.

local ORANGE   = "E8542E"
local DARK     = "1F3A44"
local PIXEL    = "Press Start 2P"
local TEAL     = "00746F"   -- worksheet tag border/text (AAIC Valley)
local WS_BAND  = "FFF6D6"   -- worksheet title band (keep in step with $ws-band in the scss)
local WS_LINE  = "E8D58A"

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
  if opts.scheme then inner = inner .. '<a:solidFill><a:schemeClr val="' .. opts.scheme .. '"/></a:solidFill>' end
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
      pandoc.Span("💻", { class = "page-num-icon" }),
      pandoc.Span(n, { class = "page-num-n" }),
    }, { class = "page-num", title = "Workbook page " .. n })
  elseif quarto.doc.is_format("pptx") then
    local pt = size_of(el, 50)
    return pandoc.RawInline("openxml",
      run("💻", { sz = pt }) ..
      run(n, { sz = pt * 0.6, bold = true, color = DARK, font = PIXEL, baseline = 30000 }))
  end
  return pandoc.Inlines({ pandoc.Str("💻 p." .. n) })
end

local function ws_num(el)
  local n = pandoc.utils.stringify(el.content)
  if quarto.doc.is_format("html") then
    return pandoc.Span({
      pandoc.Span("✏️", { class = "ws-num-icon" }),
      pandoc.Span(n, { class = "ws-num-n" }),
    }, { class = "ws-num", title = "Worksheet " .. n })
  elseif quarto.doc.is_format("pptx") then
    local pt = size_of(el, 28)
    return pandoc.RawInline("openxml",
      run("✏️ ", { sz = pt }) .. run(n, { sz = pt, bold = true, color = TEAL, font = PIXEL }))
  end
  return pandoc.Inlines({ pandoc.Str("✏️ " .. n) })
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
  if el.classes:includes("ws-num") then return ws_num(el) end
  return nil
end

-- ---------------------------------------------------------------------------
-- Upper-right corner markers (::: {.slide-corner})
-- Slide size is 16:9 = 9144000 x 5143500 EMU (914400 EMU per inch).
local EMU = 914400
local SLIDE_W = 9144000
local TITLE = { x = 457200, y = 182880, w = 8229600, h = 640080 }
local shape_id = 900

local function next_id()
  shape_id = shape_id + 1
  return shape_id
end

-- A text box at (x, y) of size (w, h) in EMU.
-- opts: fill, border, border_w (EMU), shadow, align ("l"/"ctr"), inset (EMU)
local function shape(name, x, y, w, h, runs, opts)
  local sppr = ""
  if opts.fill then
    sppr = sppr .. '<a:solidFill><a:srgbClr val="' .. opts.fill .. '"/></a:solidFill>'
  else
    sppr = sppr .. '<a:noFill/>'
  end
  if opts.border then
    sppr = sppr .. '<a:ln w="' .. (opts.border_w or 25400) .. '"><a:solidFill><a:srgbClr val="' .. opts.border .. '"/></a:solidFill>'
      .. (opts.dash and '<a:prstDash val="dash"/>' or '') .. '</a:ln>'
  end
  if opts.shadow then
    sppr = sppr .. '<a:effectLst><a:outerShdw blurRad="0" dist="38100" dir="2700000" algn="tl" rotWithShape="0">'
      .. '<a:srgbClr val="' .. opts.shadow .. '"/></a:outerShdw></a:effectLst>'
  end
  return string.format(
    '<p:sp><p:nvSpPr><p:cNvPr id="%d" name="%s"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>'
    .. '<p:spPr><a:xfrm><a:off x="%d" y="%d"/><a:ext cx="%d" cy="%d"/></a:xfrm>'
    .. '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>%s</p:spPr>'
    .. '<p:txBody><a:bodyPr wrap="none" lIns="%d" tIns="0" rIns="0" bIns="0" anchor="ctr"><a:noAutofit/></a:bodyPr>'
    .. '<a:lstStyle/><a:p><a:pPr algn="%s"/>%s</a:p></p:txBody></p:sp>',
    next_id(), name, math.floor(x), math.floor(y), math.floor(w), math.floor(h), sppr,
    math.floor(opts.inset or 0), opts.align or "ctr", runs)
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
    -- Positioned by .slide-corner in aaic_slides_style.scss. If the corner
    -- holds both a worksheet tag and computer markers, each set goes in its
    -- own coloured box (paper first, then computer) so the two read as
    -- separate things. Anything else in the corner (e.g. a typed "|") is dropped.
    local paper, computer = {}, {}
    div:walk({ Span = function(sp)
      if sp.classes:includes("ws-num") then table.insert(paper, sp)
      elseif sp.classes:includes("page-num") or sp.classes:includes("cp-letter") then
        table.insert(computer, sp)
      end
    end })
    if #paper == 0 or #computer == 0 then return div end
    local function group(items, kind)
      local inl = {}
      for _, it in ipairs(items) do table.insert(inl, it) end
      return pandoc.Span(inl, { class = "corner-group corner-" .. kind })
    end
    div.content = { pandoc.Para({
      group(paper, "paper"),
      group(computer, "computer"),
    }) }
    return div
  elseif quarto.doc.is_format("pptx") then
    -- Laid out right-to-left, vertically centred in the title band:
    -- computer markers (letter, then 💻 page) on the right, then the
    -- worksheet tag. With both, each set sits on its own coloured box.
    local x      = TITLE.x + TITLE.w - 0.12 * EMU
    local top    = TITLE.y + (TITLE.h - 0.55 * EMU) / 2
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
        .. shape("Page icon", x, y, w, h, run("💻", { sz = 38 }), {})
        .. shape("Page number", x, y + 0.04 * EMU, w, h,
             run(pandoc.utils.stringify(page.content),
               { sz = 18, bold = true, color = DARK, font = PIXEL }), {})
      x = x - 0.12 * EMU
    end

    local ws = find_class(div, "ws-num")
    if ws and (letter or page) then
      -- blue "screen" box behind the computer markers (drawn first = behind)
      local right = TITLE.x + TITLE.w
      local left  = x - 0.02 * EMU
      xml = shape("Computer panel", left, TITLE.y, right - left, TITLE.h, "", { fill = "CFE8F3" }) .. xml
      x = left - 0.12 * EMU
    end
    if ws then
      local label = "✏️ " .. pandoc.utils.stringify(ws.content)
      local w = (0.35 + 0.17 * utf8.len(label)) * EMU
      if letter or page then
        -- yellow "paper" box behind the worksheet tag
        local bw = w + 0.24 * EMU
        xml = xml .. shape("Paper panel", x + 0.12 * EMU - bw, TITLE.y, bw, TITLE.h, "", { fill = WS_BAND })
      end
      x = x - w
      xml = xml .. shape("Worksheet tag", x, top, w, 0.55 * EMU,
        run(label, { sz = 18, bold = true, color = TEAL, font = PIXEL }),
        { fill = "FFFFFF", border = TEAL, dash = true })
    end
    return pandoc.RawBlock("openxml", xml)
  end
  return div
end

-- Checkpoint slides: a level-2 heading whose slide contains a .slide-corner block.
-- Title placeholder geometry from templates/aaic-slides-template.pptx (slide master).
local function checkpoint_titles(doc)
  local blocks = doc.blocks
  for i, b in ipairs(blocks) do
    if b.t == "Header" and b.level == 2 then
      local has_corner, worksheet_only, mixed = false, false, false
      for j = i + 1, #blocks do
        local nb = blocks[j]
        if nb.t == "Header" and nb.level <= 2 then break end
        if nb.t == "Div" and nb.classes:includes("slide-corner") then
          has_corner = true
          local ws = find_class(nb, "ws-num") ~= nil
          local comp = find_class(nb, "page-num") ~= nil or find_class(nb, "cp-letter") ~= nil
          worksheet_only = ws and not comp
          mixed = ws and comp
          break
        end
      end
      if has_corner then
        if quarto.doc.is_format("html") then
          b.classes:insert("checkpoint-slide")
          if worksheet_only then b.classes:insert("worksheet-slide") end
        elseif quarto.doc.is_format("pptx") then
          local title = pandoc.utils.stringify(b.content)
          b.content = {}   -- empty heading: new slide, no template title box
          local band = shape("Checkpoint title", TITLE.x, TITLE.y, TITLE.w, TITLE.h,
            run(title, { sz = b.classes:includes("small-title") and 30 or 32, scheme = "tx2", font = "+mj-lt" }),
            { fill = worksheet_only and WS_BAND or (mixed and "F5F5F5" or "F1F9F9"),
              border = worksheet_only and WS_LINE or "DCDCDC",
              border_w = 12700, align = "l", inset = 0.12 * EMU })
          blocks:insert(i + 1, pandoc.RawBlock("openxml", band))
        end
      end
    end
  end
  return doc
end

-- Optional sections: "# Title {.optional-section}" gives that section's divider
-- slide and every slide after it, up to the next "#" heading, a warm ivory
-- background (revealjs data-background-color). Override the colour with
-- {.optional-section bg="#rrggbb"}. PPTX backgrounds come from the template
-- and cannot be set per slide from Markdown, so PPTX is left unchanged.
local OPTIONAL_BG = "#FBF7EC"

local function optional_sections(doc)
  if not quarto.doc.is_format("html") then return nil end
  local bg = nil
  for _, b in ipairs(doc.blocks) do
    if b.t == "Header" and b.level == 1 then
      if b.classes:includes("optional-section") then
        bg = b.attributes["bg"] or OPTIONAL_BG
        b.attributes["bg"] = nil
      else
        bg = nil
      end
    end
    if bg and b.t == "Header" and b.level <= 2 and not b.attributes["background-color"] then
      b.attributes["background-color"] = bg
      b.classes:insert("optional-bg")   -- lets CSS blend white images into the ivory
      -- reveal draws data-background on a separate layer, so give the slide
      -- itself the colour too; images blend (multiply) against this.
      b.attributes["style"] = "background-color: " .. bg .. ";"
    end
  end
  return doc
end

-- Checkpoint titles and corners first (they need the original headings and
-- spans), then the inline markers.
return {
  { Pandoc = optional_sections },
  { Pandoc = checkpoint_titles },
  { Div = corner },
  { Span = Span },
}
