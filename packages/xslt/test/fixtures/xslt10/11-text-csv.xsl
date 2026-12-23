<?xml version="1.0"?>
<!-- Text output: a CSV file, quoting fields with commas or quotes, and string functions to tidy them. -->
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
    xmlns:dc="http://purl.org/dc/elements/1.1/">
  <xsl:output method="text" encoding="UTF-8"/>
  <xsl:template match="/catalog">
    <xsl:text>id,title,authors,price,decade&#10;</xsl:text>
    <xsl:apply-templates select="book"/>
  </xsl:template>
  <xsl:template match="book">
    <xsl:value-of select="@id"/>
    <xsl:text>,</xsl:text>
    <xsl:call-template name="field"><xsl:with-param name="value" select="dc:title"/></xsl:call-template>
    <xsl:text>,</xsl:text>
    <xsl:call-template name="field">
      <xsl:with-param name="value">
        <xsl:for-each select="author">
          <xsl:if test="position() &gt; 1">; </xsl:if>
          <xsl:value-of select="substring-after(., ' ')"/>
          <xsl:text>, </xsl:text>
          <xsl:value-of select="substring-before(., ' ')"/>
        </xsl:for-each>
      </xsl:with-param>
    </xsl:call-template>
    <xsl:text>,</xsl:text>
    <xsl:value-of select="price"/>
    <xsl:text>,</xsl:text>
    <xsl:value-of select="concat(substring(year, 1, 3), '0s')"/>
    <xsl:text>&#10;</xsl:text>
  </xsl:template>
  <xsl:template name="field">
    <xsl:param name="value"/>
    <xsl:choose>
      <xsl:when test="contains($value, ',') or contains($value, '&quot;') or contains($value, &quot;'&quot;)">
        <xsl:text>"</xsl:text>
        <xsl:value-of select="$value"/>
        <xsl:text>"</xsl:text>
      </xsl:when>
      <xsl:otherwise><xsl:value-of select="$value"/></xsl:otherwise>
    </xsl:choose>
  </xsl:template>
</xsl:stylesheet>
