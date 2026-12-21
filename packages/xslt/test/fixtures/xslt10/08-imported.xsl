<?xml version="1.0"?>
<!-- The module 08-imports.xsl imports: rules it overrides, and a named template it keeps. -->
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
    xmlns:dc="http://purl.org/dc/elements/1.1/" exclude-result-prefixes="dc">
  <xsl:template match="book">
    <base-book id="{@id}"/>
  </xsl:template>
  <xsl:template match="dc:title">
    <base-title><xsl:value-of select="."/></base-title>
  </xsl:template>
  <xsl:template name="signature">
    <signature>imported</signature>
  </xsl:template>
  <xsl:template match="*" mode="toc">
    <base-toc/>
  </xsl:template>
</xsl:stylesheet>
