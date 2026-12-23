<?xml version="1.0"?>
<!-- Constructing nodes: computed element and attribute names, attribute sets, comments, processing instructions, and xsl:copy. -->
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
    xmlns:dc="http://purl.org/dc/elements/1.1/" exclude-result-prefixes="dc">
  <xsl:output method="xml" omit-xml-declaration="yes"/>
  <xsl:attribute-set name="common">
    <xsl:attribute name="source">catalog</xsl:attribute>
    <xsl:attribute name="kind">book</xsl:attribute>
  </xsl:attribute-set>
  <xsl:attribute-set name="priced" use-attribute-sets="common">
    <xsl:attribute name="kind">priced-book</xsl:attribute>
  </xsl:attribute-set>
  <xsl:template match="/catalog">
    <out>
      <xsl:processing-instruction name="render">mode="compact"</xsl:processing-instruction>
      <xsl:comment> generated from <xsl:value-of select="@updated"/> </xsl:comment>
      <xsl:apply-templates select="book"/>
      <xsl:element name="summary" use-attribute-sets="common">
        <xsl:attribute name="{concat('n', count(book))}">yes</xsl:attribute>
      </xsl:element>
    </out>
  </xsl:template>
  <xsl:template match="book">
    <xsl:element name="{@genre}" use-attribute-sets="priced">
      <xsl:attribute name="title"><xsl:value-of select="dc:title"/></xsl:attribute>
      <xsl:copy-of select="@lang"/>
      <xsl:copy>
        <xsl:attribute name="copied">shallow</xsl:attribute>
      </xsl:copy>
    </xsl:element>
  </xsl:template>
</xsl:stylesheet>
