<?xml version="1.0"?>
<!-- Axes and positions: position() and last() in predicates and loops, siblings, ancestors, and counts along axes. -->
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <xsl:output method="text"/>
  <xsl:strip-space elements="*"/>
  <xsl:template match="/">
    <xsl:for-each select="//para">
      <xsl:value-of select="concat(position(), '/', last(), ' in ', ../@id, ', depth ', count(ancestor::*), ', before ', count(preceding::para), ', after ', count(following::para), '&#10;')"/>
    </xsl:for-each>
    <xsl:for-each select="//item">
      <xsl:value-of select="."/>
      <xsl:if test="following-sibling::item"> then </xsl:if>
      <xsl:if test="not(following-sibling::item)">&#10;</xsl:if>
    </xsl:for-each>
    <xsl:value-of select="concat(//item[last()], ' ', //item[position() = last() - 1], ' ', (//item)[1], '&#10;')"/>
    <xsl:value-of select="concat(count(//section), ' ', count(//section/section), ' ', count(//*[@id]), ' ', name(//item[2]/..), '&#10;')"/>
    <xsl:value-of select="concat(//heading[. = 'A detail']/ancestor-or-self::*[@id][1]/@id, ' ', count(//para[1]), ' ', count((//para)[1]), '&#10;')"/>
    <xsl:for-each select="//section/heading">
      <xsl:value-of select="concat(., ': ', count(following-sibling::*), ' ', name(preceding-sibling::*[1]), '|', '&#10;')"/>
    </xsl:for-each>
  </xsl:template>
</xsl:stylesheet>
