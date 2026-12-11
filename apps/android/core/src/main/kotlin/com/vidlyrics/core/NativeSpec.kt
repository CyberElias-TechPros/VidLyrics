package com.vidlyrics.core

/** A declarative subset of VidLyrics video specs. Never evaluates code or fetches an asset. */
internal fun compileNativeSpec(base: Project, text: String): Project {
    checkDraftText(text)
    val trimmed = text.trim()
    val json = if (trimmed.startsWith("```json\n", ignoreCase = true) && trimmed.endsWith("\n```")) {
        trimmed.substringAfter('\n').substringBeforeLast("\n```")
    } else trimmed
    val root = SpecFields(Json.parse(json).asObject ?: error("Expected a VidLyrics video spec object."), "Spec")
    root.only("kind", "version", "title", "author", "language", "aspect", "customSize", "theme", "fps", "codec",
        "accent", "background", "typography", "karaoke", "motion", "intro", "outro", "watermark", "scenes")
    val kind = root.text("kind", 64) ?: "vidlyrics.spec"
    require(kind == "vidlyrics.spec") { "Expected kind ‘vidlyrics.spec’; use Import project for an editable project file." }
    root.integer("version", 1..3)
    val theme = root.text("theme", 64)
    require(theme == null || THEMES.any { it.id == theme }) { "Theme ‘$theme’ isn't available on Android. Omit theme or choose a native theme." }
    val aspect = root.option("aspect", AspectId.entries, AspectId::wire) ?: base.design.aspectId
    val size = root.obj("customSize")?.run {
        only("width", "height")
        val w = integer("width", 128..7680) ?: error("customSize.width is required.")
        val h = integer("height", 128..4320) ?: error("customSize.height is required.")
        require(w % 2 == 0 && h % 2 == 0) { "Custom size must use even pixel dimensions." }
        w to h
    } ?: base.design.customSize
    require(aspect != AspectId.CUSTOM || size != null) { "A custom aspect requires customSize." }
    var design = (theme?.let { designFromTheme(it) } ?: base.design).copy(aspectId = aspect, customSize = size)
    design = design.copy(
        accent = if (root.contains("accent")) root.color("accent") else design.accent,
        karaoke = design.karaoke.copy(mode = root.option("karaoke", KaraokeMode.entries, KaraokeMode::wire) ?: KaraokeMode.NONE),
        intro = root.card("intro", design.intro), outro = root.card("outro", design.outro))
    root.obj("background")?.let { bg ->
        bg.only("kind", "colors", "motion", "scrim")
        val background = design.background
        val kindId = bg.option("kind", BackgroundKind.entries, BackgroundKind::wire) ?: background.kind
        val colors = bg.array("colors", 8)?.mapIndexed { i, v ->
            colorValue(v.asString ?: error("background.colors[$i] must be a color."), "background.colors[$i]")
        }
        require(colors == null || colors.isNotEmpty()) { "Add at least one background color." }
        design = design.copy(background = background.copy(kind = kindId,
            colors = colors ?: background.colors, motion = bg.num("motion", 0.0, 2.0) ?: background.motion,
            scrim = bg.num("scrim", 0.0, 1.0) ?: background.scrim))
    }
    root.obj("typography")?.let { type ->
        type.only("fontStack", "weight", "sizeRatio", "lineHeight", "letterSpacing", "align", "anchor", "uppercase", "color", "activeColor", "outlineWidth")
        val t = design.typography
        design = design.copy(typography = t.copy(fontStack = type.text("fontStack", 512) ?: t.fontStack,
            weight = type.integer("weight", 100..900) ?: t.weight, sizeRatio = type.num("sizeRatio", .015, .3) ?: t.sizeRatio,
            lineHeight = type.num("lineHeight", .8, 3.0) ?: t.lineHeight,
            letterSpacing = type.num("letterSpacing", -.2, .5) ?: t.letterSpacing,
            align = type.option("align", TextAlign.entries, TextAlign::wire) ?: t.align,
            anchor = type.option("anchor", VerticalAnchor.entries, VerticalAnchor::wire) ?: t.anchor,
            uppercase = type.flag("uppercase") ?: t.uppercase, color = type.color("color") ?: t.color,
            activeColor = type.color("activeColor") ?: t.activeColor, outlineWidth = type.num("outlineWidth", 0.0, 40.0) ?: t.outlineWidth))
    }
    root.obj("motion")?.let { motion ->
        motion.only("enter", "exit", "enterMs", "exitMs", "overlapMs", "intensity")
        val m = design.motion
        design = design.copy(motion = m.copy(enter = motion.option("enter", MotionEnter.entries, MotionEnter::wire) ?: m.enter,
            exit = motion.option("exit", MotionExit.entries, MotionExit::wire) ?: m.exit,
            enterUs = motion.num("enterMs", 0.0, 5000.0)?.let(Time::fromMs) ?: m.enterUs,
            exitUs = motion.num("exitMs", 0.0, 5000.0)?.let(Time::fromMs) ?: m.exitUs,
            overlapUs = motion.num("overlapMs", 0.0, 5000.0)?.let(Time::fromMs) ?: m.overlapUs,
            intensity = motion.num("intensity", 0.0, 2.0) ?: m.intensity))
    }
    if (root.contains("watermark")) {
        val mark = root.obj("watermark")
        mark?.only("text", "position", "opacity")
        design = design.copy(brand = if (mark == null) BrandSpec() else BrandSpec(enabled = true,
            text = mark.text("text", 200) ?: "", position = mark.option("position", BrandPosition.entries, BrandPosition::wire)
                ?: BrandPosition.BOTTOM_RIGHT, opacity = mark.num("opacity", 0.0, 1.0) ?: 0.7))
    }
    val scenes = root.array("scenes", 2000).orEmpty()
    require(scenes.isNotEmpty()) { "Add at least one scene to the spec." }
    val ids = mutableSetOf<String>()
    val sections = linkedMapOf<String, Section>()
    var cursor = 0L
    val lines = scenes.mapIndexed { index, value ->
        val path = "scenes[$index]"
        val scene = SpecFields(value.asObject ?: error("$path must be an object."), path)
        scene.only("id", "text", "start", "end", "duration", "pauseAfter", "layout", "subtext", "narration", "speaker", "locked", "section", "style")
        val caption = scene.text("text", 4000)?.trim()?.takeIf(String::isNotBlank) ?: error("$path.text is required.")
        val start = scene.seconds("start", 1200.0) ?: cursor
        val elapsed = if (scene.textIfString("duration") == "auto") null else scene.seconds("duration", 600.0)
        require(elapsed == null || elapsed > 0) { "$path.duration must be positive." }
        val explicitEnd = scene.seconds("end", 1200.0)
        require(explicitEnd == null || elapsed == null) { "$path: use end or duration, not both." }
        val end = explicitEnd ?: (start + (elapsed ?: readingTime(caption)))
        require(end > start && end <= MAX_DRAFT_DURATION_US) { "$path: the end must be after the start and within 20 minutes." }
        cursor = end + (scene.seconds("pauseAfter", 30.0) ?: 0)
        val line = timedDraftLine(caption, start, end, elapsed != null || explicitEnd != null || scene.contains("start"))
        val id = scene.text("id", 128) ?: line.id
        require(id.isNotBlank() && ids.add(id)) { "$path.id must be nonempty and unique." }
        val layout = scene.text("layout", 24) ?: "caption"
        require(layout in listOf("caption", "title", "quote")) { "$path.layout ‘$layout’ needs the web editor. Android supports caption, title and quote." }
        val style = scene.obj("style")
        style?.only("sizeRatio", "weight", "color", "uppercase", "align")
        val speaker = scene.text("speaker", 8)
        require(speaker == null || speaker in listOf("A", "B")) { "$path.speaker must be A or B." }
        val section = scene.text("section", 64)?.takeIf(String::isNotBlank)?.let { label ->
            sections.getOrPut(label) { Section(newId("sec"), SectionKind.UNKNOWN, label, 1) }
        }
        val result = line.copy(id = id, sectionId = section?.id, speaker = speaker, locked = scene.flag("locked") ?: false,
            translation = scene.text("subtext", 600), narration = scene.text("narration", 4000),
            style = LineStyle(sizeRatio = style?.num("sizeRatio", .015, .4) ?: when (layout) {
                "title" -> .10; "quote" -> .065; else -> null
            }, weight = style?.integer("weight", 100..900) ?: if (layout == "title") 800 else null,
                color = style?.color("color"), uppercase = style?.flag("uppercase"),
                align = style?.option("align", TextAlign.entries, TextAlign::wire) ?: if (layout == "quote") TextAlign.LEFT else null))
        result.copy(words = interpolateWords(result, start, end))
    }.sortedBy { it.start }
    val (width, height) = compositionSize(design)
    val codec = root.option("codec", listOf(CodecId.H264, CodecId.HEVC), CodecId::wire) ?: CodecId.H264
    return base.copy(meta = base.meta.copy(title = root.text("title", 300) ?: base.meta.title,
        artist = root.text("author", 300) ?: base.meta.artist, language = root.text("language", 16) ?: base.meta.language),
        lyrics = LyricsState(LyricSource.SPEC, text, null, lines), sections = sections.values.toList(), design = design,
        export = base.export.copy(presetId = "custom", width = width, height = height,
            fps = root.integer("fps", 12..60) ?: base.export.fps, codec = codec))
}

private val HEX_RGB = Regex("#[0-9a-fA-F]{6}")
private fun colorValue(value: String, path: String): String {
    require(HEX_RGB.matches(value)) { "$path must use a #RRGGBB color." }
    return value
}

private class SpecFields(private val data: Map<String, JsonValue>, private val path: String) {
    fun contains(key: String) = data.containsKey(key)
    private fun raw(key: String) = data[key]?.takeUnless { it is JsonValue.Null }
    private fun fail(key: String, message: String): Nothing = error("$path.$key: $message")
    fun only(vararg keys: String) {
        data.forEach { (key, value) ->
            if (key !in keys && value != JsonValue.Null && value.asArray?.isEmpty() != true) {
                fail(key, "not supported on Android. Remove it or use the web editor.")
            }
        }
    }
    fun textIfString(key: String): String? = raw(key)?.asString
    fun text(key: String, max: Int): String? = raw(key)?.let {
        val text = it.asString ?: fail(key, "expected text.")
        if (text.length > max) fail(key, "use at most $max characters.")
        text
    }
    fun color(key: String) = text(key, 7)?.let { colorValue(it, "$path.$key") }
    fun flag(key: String): Boolean? = raw(key)?.let { it.asBoolean ?: fail(key, "expected true or false.") }
    fun num(key: String, min: Double, max: Double): Double? = raw(key)?.let {
        val n = it.asDouble ?: fail(key, "expected a number.")
        if (n !in min..max) fail(key, "use a number from $min to $max.")
        n
    }
    fun integer(key: String, range: IntRange) = num(key, range.first.toDouble(), range.last.toDouble())?.let {
        if (it % 1 != 0.0) fail(key, "expected a whole number.")
        it.toInt()
    }
    fun seconds(key: String, max: Double) = num(key, 0.0, max)?.let(Time::fromSeconds)
    fun obj(key: String): SpecFields? = raw(key)?.let {
        SpecFields(it.asObject ?: fail(key, "expected an object."), "$path.$key")
    }
    fun array(key: String, max: Int): List<JsonValue>? = raw(key)?.let {
        val array = it.asArray ?: fail(key, "expected a list.")
        if (array.size > max) fail(key, "use at most $max entries.")
        array
    }
    fun <T> option(key: String, values: Iterable<T>, wire: (T) -> String): T? = text(key, 64)?.let { name ->
        values.firstOrNull { wire(it) == name } ?: fail(key, "‘$name’ is not supported on Android.")
    }
    fun card(key: String, previous: CardSpec): CardSpec {
        if (!contains(key)) return previous
        val card = obj(key) ?: return CardSpec()
        card.only("title", "subtitle", "duration")
        val duration = card.seconds("duration", 30.0) ?: 2_500_000L
        if (duration == 0L) fail(key, "set a positive card duration.")
        return CardSpec(true, card.text("title", 200) ?: "", card.text("subtitle", 400) ?: "", duration)
    }
}
