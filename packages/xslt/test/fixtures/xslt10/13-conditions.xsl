<?xml version="1.0"?>
<!-- Conditions and parameters: xsl:choose, tests on node-sets and strings, a stylesheet parameter, and template parameters. -->
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
    xmlns:dc="http://purl.org/dc/elements/1.1/" exclude-result-prefixes="dc">
  <xsl:output method="xml" omit-xml-declaration="yes"/>
  <xsl:param name="currency" select="'GBP'"/>
  <xsl:param name="limit" select="10"/>
  <xsl:template match="/catalog">
    <out currency="{$currency}" limit="{$limit}">
      <xsl:apply-templates select="book">
        <xsl:with-param name="label" select="'item'"/>
      </xsl:apply-templates>
    </out>
  </xsl:template>
  <xsl:template match="book">
    <xsl:param name="label" select="'none'"/>
    <xsl:param name="unused" select="'default'"/>
    <xsl:element name="{$label}">
      <xsl:attribute name="id"><xsl:value-of select="@id"/></xsl:attribute>
      <xsl:choose>
        <xsl:when test="price/@currency != $currency">foreign</xsl:when>
        <xsl:when test="price &gt; $limit">dear</xsl:when>
        <xsl:when test="price &lt;= $limit">cheap</xsl:when>
        <xsl:otherwise>unpriced</xsl:otherwise>
      </xsl:choose>
      <xsl:if test="author[2]"> several</xsl:if>
      <xsl:if test="tags = 'absurdism'"> absurd</xsl:if>
      <xsl:if test="not(tags/text())"> untagged</xsl:if>
      <xsl:if test="$unused = 'default'"> <xsl:value-of select="$unused"/></xsl:if>
    </xsl:element>
  </xsl:template>
</xsl:stylesheet>
