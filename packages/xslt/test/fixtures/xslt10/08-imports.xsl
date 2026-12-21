<?xml version="1.0"?>
<!-- xsl:import and xsl:apply-imports, modes, and priorities between rules that match the same nodes. -->
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
    xmlns:dc="http://purl.org/dc/elements/1.1/" exclude-result-prefixes="dc">
  <xsl:import href="08-imported.xsl"/>
  <xsl:output method="xml" omit-xml-declaration="yes"/>
  <xsl:template match="/catalog">
    <out>
      <toc><xsl:apply-templates select="book" mode="toc"/></toc>
      <body><xsl:apply-templates select="book"/></body>
      <xsl:call-template name="signature"/>
    </out>
  </xsl:template>
  <xsl:template match="book[@genre = 'fiction']">
    <fiction>
      <xsl:apply-imports/>
      <xsl:apply-templates select="dc:title"/>
    </fiction>
  </xsl:template>
  <xsl:template match="book[@lang = 'fr']" priority="2">
    <french><xsl:apply-imports/></french>
  </xsl:template>
  <xsl:template match="book[1]" mode="toc">
    <first-entry><xsl:value-of select="dc:title"/></first-entry>
  </xsl:template>
  <xsl:template match="book" mode="toc" priority="-1">
    <entry><xsl:apply-imports/></entry>
  </xsl:template>
</xsl:stylesheet>
