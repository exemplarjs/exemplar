<?xml version="1.0"?>
<!-- The built-in rules: text copied through, attributes left out, and the rules applying in a mode. -->
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <xsl:output method="xml" omit-xml-declaration="yes"/>
  <xsl:template match="/">
    <out>
      <all><xsl:apply-templates select="//section[@id = 's1.1']"/></all>
      <moded><xsl:apply-templates select="//list" mode="m"/></moded>
      <attribute><xsl:apply-templates select="//section/@id"/></attribute>
    </out>
  </xsl:template>
  <xsl:template match="item[2]" mode="m">[<xsl:value-of select="."/>]</xsl:template>
  <xsl:template match="b">*<xsl:apply-templates/>*</xsl:template>
</xsl:stylesheet>
