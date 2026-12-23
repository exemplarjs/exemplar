<?xml version="1.0"?>
<!-- xsl:number at single, multiple and any levels, with count and from patterns and several formats. -->
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <xsl:output method="text"/>
  <xsl:strip-space elements="*"/>
  <xsl:template match="/">
    <xsl:apply-templates select="//heading"/>
    <xsl:apply-templates select="//item"/>
    <xsl:apply-templates select="//para" mode="any"/>
  </xsl:template>
  <xsl:template match="heading">
    <xsl:number level="multiple" count="section" format="1.1 "/>
    <xsl:value-of select="."/>
    <xsl:text>&#10;</xsl:text>
  </xsl:template>
  <xsl:template match="item">
    <xsl:number format="a) "/>
    <xsl:number format="I "/>
    <xsl:number format="01 "/>
    <xsl:number value="position() * 10" format="i"/>
    <xsl:text> </xsl:text>
    <xsl:value-of select="."/>
    <xsl:text>&#10;</xsl:text>
  </xsl:template>
  <xsl:template match="para" mode="any">
    <xsl:text>para </xsl:text>
    <xsl:number level="any" count="para"/>
    <xsl:text> in section </xsl:text>
    <xsl:number level="any" count="para" from="section"/>
    <xsl:text>&#10;</xsl:text>
  </xsl:template>
</xsl:stylesheet>
