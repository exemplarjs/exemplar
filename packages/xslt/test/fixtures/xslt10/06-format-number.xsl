<?xml version="1.0"?>
<!-- format-number with the default decimal format and named ones: grouping, percent, negative patterns, NaN. -->
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <xsl:output method="text"/>
  <xsl:decimal-format name="european" decimal-separator="," grouping-separator="." NaN="keine Zahl"/>
  <xsl:decimal-format name="signs" minus-sign="~" infinity="forever" percent="%" per-mille="‰"/>
  <xsl:template match="/">
    <xsl:for-each select="//price">
      <xsl:value-of select="format-number(., '#,##0.00')"/>
      <xsl:text> | </xsl:text>
      <xsl:value-of select="format-number(. * 1000, '#.##0,00', 'european')"/>
      <xsl:text> | </xsl:text>
      <xsl:value-of select="format-number(. div 100, '0.0%')"/>
      <xsl:text>&#10;</xsl:text>
    </xsl:for-each>
    <xsl:value-of select="format-number(-1234.5, '#,##0.0;(#,##0.0)')"/>
    <xsl:text>&#10;</xsl:text>
    <xsl:value-of select="format-number(-7, '0', 'signs')"/>
    <xsl:text> </xsl:text>
    <xsl:value-of select="format-number(1 div 0, '0', 'signs')"/>
    <xsl:text> </xsl:text>
    <xsl:value-of select="format-number(0.25, '0‰', 'signs')"/>
    <xsl:text>&#10;</xsl:text>
    <xsl:value-of select="format-number(0.5, '0')"/>
    <xsl:text> </xsl:text>
    <xsl:value-of select="format-number(1.5, '0')"/>
    <xsl:text> </xsl:text>
    <xsl:value-of select="format-number(2.5, '0')"/>
    <xsl:text> </xsl:text>
    <xsl:value-of select="format-number(1234567.891, '#,###.##')"/>
    <xsl:text> </xsl:text>
    <xsl:value-of select="format-number(42, '000000')"/>
    <xsl:text>&#10;</xsl:text>
  </xsl:template>
</xsl:stylesheet>
